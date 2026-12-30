// src/utils/secureStorage.js
import { encrypt, decrypt } from './crypto.js';
import { logger } from './logger.js';

let activeKey = null;
let activeKeyOwnerId = null;
const memCache = new Map(); // key → plaintext string | null

// Per-key write fencing (PR #312): encrypted writes to the same key
// are serialized in issue order on a promise chain, and each carries
// a monotonic sequence. Without this, two concurrent setItem calls
// race their async encryption — the older value can finish last and
// overwrite a newer durable receipt. removeItem bumps the sequence
// so a queued/in-flight write cannot resurrect a removed key.
const writeSeq = new Map(); // key → latest issued sequence
const removedThrough = new Map(); // key → highest sequence fenced by removeItem
const writeChain = new Map(); // key → tail promise of queued writes

// Synchronous auth/key epoch: increments on EVERY setActiveKey /
// clearActiveKey, and listeners are notified synchronously during that
// call — before AuthContext updates React state and regardless of
// whether any consumer component is mounted. Async work that captured
// an older epoch (a late login GET, a queued write, a decrypt) must
// not persist user-scoped data afterwards: after logout there is no
// key (plaintext), and after an account switch the active key belongs
// to a different account (PR #312 review).
let authEpoch = 0;
const authEpochListeners = new Set();

export function getAuthEpoch() {
  return authEpoch;
}

/** Subscribe to auth epoch changes. Returns an unsubscribe function. */
export function subscribeAuthEpoch(listener) {
  authEpochListeners.add(listener);
  return () => authEpochListeners.delete(listener);
}

function bumpAuthEpoch(kind) {
  authEpoch += 1;
  for (const listener of [...authEpochListeners]) {
    try {
      listener(authEpoch, kind);
    } catch (err) {
      logger.debug('[secureStorage] auth epoch listener failed', err);
    }
  }
}

/**
 * Returns true for user-scoped travel data keys that should be encrypted.
 * Pattern: swiss-tracker-u{digits}-...
 * Excludes: swiss-tracker-auth, cache:*, swiss-tracker-theme, etc.
 */
function shouldEncrypt(key) {
  return /^swiss-tracker-u\d/.test(key);
}

function keyOwnerId(key) {
  const match = /^swiss-tracker-u(\d+)-/.exec(key);
  return match ? match[1] : null;
}

/**
 * True only when an encryption key has been derived AND it belongs to
 * this exact account. Restored logins render with an auth object before
 * deriveKey/warmCache finish; until this is true, user-scoped reads and
 * writes must fail closed instead of landing in plaintext (PR #312).
 * Never exposes the key itself.
 */
export function isKeyReadyFor(userId) {
  return Boolean(
    activeKey &&
    userId !== null && userId !== undefined &&
    activeKeyOwnerId !== null &&
    String(activeKeyOwnerId) === String(userId)
  );
}

/** Call after deriveKey() completes on login, with the owning user id. */
export function setActiveKey(key, ownerId = null) {
  if (String(activeKeyOwnerId) !== String(ownerId)) memCache.clear();
  activeKey = key;
  activeKeyOwnerId = ownerId;
  bumpAuthEpoch('set');
}

/** Call on logout — wipes the in-memory cache and drops the key. */
export function clearActiveKey() {
  activeKey = null;
  activeKeyOwnerId = null;
  memCache.clear();
  bumpAuthEpoch('clear');
}

/**
 * Pre-warm the cache by decrypting all localStorage keys for a given userId.
 * Call this at login BEFORE the rest of the app initialises so that
 * synchronous reads via getItemSync() return plaintext from cache.
 */
export async function warmCache(userId) {
  const prefix = `swiss-tracker-u${userId}-`;
  // Accepted writes for this account may still be encrypting (e.g. a
  // toggle accepted just before logout, then immediate re-login).
  // Reading localStorage before they commit would cache the stale
  // value (or null) over the newer receipt, so drain the per-key
  // write chains for this namespace first (PR #312 review).
  for (;;) {
    const tails = [...writeChain.entries()]
      .filter(([k]) => k.startsWith(prefix))
      .map(([, tail]) => tail);
    if (tails.length === 0) break;
    await Promise.allSettled(tails);
  }
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(prefix)) keys.push(k);
  }
  await Promise.all(keys.map((k) => secureStorage.getItem(k)));
}

export const secureStorage = {
  /**
   * Async read. Decrypts if activeKey is set and key matches encrypt pattern.
   * Falls back to raw value on decrypt failure (handles pre-encryption plaintext).
   * Populates memCache so subsequent getItemSync() calls return immediately.
   */
  async getItem(key) {
    if (memCache.has(key)) return memCache.get(key);
    const epochAtStart = authEpoch;
    const seqAtStart = writeSeq.get(key) ?? 0;

    // User-scoped data without this account's key ready: fail closed.
    // Returning the raw value would hand ciphertext (or legacy
    // plaintext) to a session that has not proven key ownership yet.
    if (shouldEncrypt(key) && !isKeyReadyFor(keyOwnerId(key))) return null;

    const raw = localStorage.getItem(key);
    if (raw === null) {
      memCache.set(key, null);
      return null;
    }

    if (activeKey && shouldEncrypt(key)) {
      try {
        const plaintext = await decrypt(activeKey, raw);
        // Logout/switch during decrypt cleared the cache; do not
        // repopulate it with this account's plaintext afterwards.
        if (authEpoch === epochAtStart && (writeSeq.get(key) ?? 0) === seqAtStart) memCache.set(key, plaintext);
        return plaintext;
      } catch {
        // Pre-encryption plaintext or corrupt data — return as-is
        logger.debug('[secureStorage] decrypt fallback for', key);
        if (authEpoch === epochAtStart && (writeSeq.get(key) ?? 0) === seqAtStart) memCache.set(key, raw);
        return raw;
      }
    }

    return raw;
  },

  /**
   * Async write. Encrypts if activeKey is set and key matches encrypt pattern.
   * Updates memCache synchronously so getItemSync() is immediately consistent.
   */
  async setItem(key, value) {
    if (shouldEncrypt(key)) {
      // Fail closed: never persist user-scoped data in plaintext, and
      // never under another account's key. Callers gate on
      // isKeyReadyFor(); this is the last line of defence if one
      // races key derivation, logout, or an account switch.
      if (!isKeyReadyFor(keyOwnerId(key))) return false;
      const ownerId = keyOwnerId(key);
      const keyAtStart = activeKey;
      memCache.set(key, value);
      const seq = (writeSeq.get(key) ?? 0) + 1;
      writeSeq.set(key, seq);
      // Ordered durable commit under the captured owner key: the
      // write was accepted while this account's key was ready, so it
      // must land as ciphertext in that account's namespace even if
      // logout/account-switch happens before encryption finishes —
      // dropping it loses an accepted toggle/receipt, and writing it
      // in plaintext or under the next account's key would leak.
      // Serialization per key means an older write can never commit
      // after a newer one; the sequence check fences writes issued
      // before a removeItem so they cannot resurrect the key.
      const commit = async () => {
        let encrypted;
        try {
          encrypted = await encrypt(keyAtStart, value);
        } catch (err) {
          logger.debug('[secureStorage] encrypt failed for', key, err);
          return false;
        }
        if (seq <= (removedThrough.get(key) ?? 0)) return false; // removed after issue
        localStorage.setItem(key, encrypted);
        // Refresh the cache only if this account's key is still (or
        // again) the active one; never repopulate plaintext into a
        // logged-out or different account's session.
        // Gate on the latest issued sequence: if a newer write is
        // already queued, its value is what memCache holds (setItem
        // updates the cache synchronously at issue time) — resetting
        // it to this older value would make a following toggle read
        // the stale receipt and durably drop the newer entry.
        if (isKeyReadyFor(ownerId) && writeSeq.get(key) === seq) memCache.set(key, value);
        return true;
      };
      const tail = (writeChain.get(key) ?? Promise.resolve()).then(commit, commit);
      writeChain.set(key, tail);
      try {
        return await tail;
      } finally {
        if (writeChain.get(key) === tail) writeChain.delete(key);
      }
    }
    memCache.set(key, value);
    localStorage.setItem(key, value);
    return true;
  },

  /**
   * Synchronous read from the in-memory cache.
   * Returns null for encrypted keys not yet in cache (before warmCache).
   * Falls through to localStorage for non-encrypted keys (anonymous users, settings).
   */
  getItemSync(key) {
    if (memCache.has(key)) return memCache.get(key);
    if (shouldEncrypt(key)) return null;
    return localStorage.getItem(key);
  },

  /** Removes from both cache and localStorage, fencing queued writes. */
  removeItem(key) {
    removedThrough.set(key, writeSeq.get(key) ?? 0);
    memCache.delete(key);
    localStorage.removeItem(key);
  },
};
