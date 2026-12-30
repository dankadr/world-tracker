// src/utils/secureStorage.js
import { encrypt, decrypt } from './crypto.js';
import { logger } from './logger.js';

let activeKey = null;
let activeKeyOwnerId = null;
const memCache = new Map(); // key → plaintext string | null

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
        if (authEpoch === epochAtStart) memCache.set(key, plaintext);
        return plaintext;
      } catch {
        // Pre-encryption plaintext or corrupt data — return as-is
        logger.debug('[secureStorage] decrypt fallback for', key);
        if (authEpoch === epochAtStart) memCache.set(key, raw);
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
      const epochAtStart = authEpoch;
      const keyAtStart = activeKey;
      memCache.set(key, value);
      const encrypted = await encrypt(keyAtStart, value);
      if (authEpoch !== epochAtStart || activeKey !== keyAtStart) return false;
      localStorage.setItem(key, encrypted);
      return true;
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

  /** Removes from both cache and localStorage. */
  removeItem(key) {
    memCache.delete(key);
    localStorage.removeItem(key);
  },
};
