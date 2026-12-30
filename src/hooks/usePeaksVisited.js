import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../context/AuthContext';
import { invalidateBulkCache } from '../utils/api';
import { emitVisitedChange } from '../utils/events';
import { secureStorage, getAuthEpoch, subscribeAuthEpoch, isKeyReadyFor } from '../utils/secureStorage';

const TRACKER_ID = 'peaks';
const DEBOUNCE_MS = 800;

// --------------- localStorage helpers ---------------
function storagePrefix(userId) {
  return userId ? `swiss-tracker-u${userId}-` : 'swiss-tracker-';
}

function loadLocal(userId) {
  try {
    const raw = secureStorage.getItemSync(storagePrefix(userId) + 'visited-' + TRACKER_ID);
    if (raw) {
      const arr = JSON.parse(raw);
      if (Array.isArray(arr)) return new Set(arr.map(String));
    }
  } catch { /* ignore */ }
  return new Set();
}

function saveLocal(set, userId) {
  secureStorage.setItem(storagePrefix(userId) + 'visited-' + TRACKER_ID, JSON.stringify([...set]));
}

// Pending per-account mutations: id -> { on, version }. Persisted so a
// debounced change that has not reached the server yet (logout, page
// close, failed PATCH) is reconciled on the next login GET instead of
// being overwritten by a stale remote set. An entry is cleared ONLY
// when a PATCH carrying that exact version succeeds — never because a
// GET snapshot appears to satisfy it: an older contradictory PATCH may
// still be in flight and commit after that GET, so clearing on GET
// satisfaction can irreversibly lose the newer intent (PR #312).
function pendingKey(userId) {
  return storagePrefix(userId) + 'visited-' + TRACKER_ID + '-pending';
}

function loadPending(userId) {
  try {
    const raw = secureStorage.getItemSync(pendingKey(userId));
    if (raw) {
      const obj = JSON.parse(raw);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        const map = new Map();
        for (const [id, entry] of Object.entries(obj)) {
          if (entry && typeof entry.on === 'boolean') {
            map.set(String(id), { on: entry.on, version: String(entry.version || '') });
          }
        }
        return map;
      }
    }
  } catch { /* ignore */ }
  return new Map();
}

function savePending(userId, map) {
  secureStorage.setItem(pendingKey(userId), JSON.stringify(Object.fromEntries(map)));
}

let mutationCounter = 0;
function nextVersion() {
  mutationCounter += 1;
  return `${Date.now()}-${mutationCounter}-${Math.random().toString(36).slice(2)}`;
}

function recordPending(userId, id, on) {
  if (!userId) return;
  const pending = loadPending(userId);
  pending.set(String(id), { on, version: nextVersion() });
  savePending(userId, pending);
}

// Clear entries a successful PATCH carried, unless a newer mutation of
// the same id replaced the entry while the PATCH was in flight.
function clearPendingCarried(userId, carried) {
  if (!userId || !carried || carried.size === 0) return;
  const pending = loadPending(userId);
  let changed = false;
  for (const [id, entry] of carried) {
    const current = pending.get(id);
    if (current && current.version === entry.version && current.on === entry.on) {
      pending.delete(id);
      changed = true;
    }
  }
  if (changed) savePending(userId, pending);
}

// --------------- API helpers ---------------
async function fetchVisitedRemote(token) {
  try {
    const res = await fetch(`/api/visited/${TRACKER_ID}`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return new Set((data.regions || []).map(String));
  } catch { return null; }
}

async function patchVisitedRemote(id, on, token) {
  try {
    const res = await fetch(`/api/visited/${TRACKER_ID}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      // Per-ID idempotent intent: never a full-set replacement, so a
      // toggle before the login GET establishes the server baseline
      // cannot delete remote-only records (PR #312 review).
      body: JSON.stringify({ region: id, action: on ? 'add' : 'remove' }),
      keepalive: true,
    });
    if (!res.ok) { console.error(`patchVisitedRemote PATCH failed: ${res.status}`); return false; }
    return true;
  } catch (err) { console.error('patchVisitedRemote network error:', err); return false; }
}

// --------------- shared store ---------------
// PeaksLayer (map) and PeaksPanel (sidebar) both consume this hook. They
// MUST share one state and one persistence owner: with per-component state,
// a toggle on one surface was invisible to the other and its debounced
// full-set write overwrote the first surface's summits (PR #312 review).
// So the state lives in this module-level store; every hook instance
// subscribes to the same snapshot, and writes are debounced + serialized
// per identity here, not per component.
//
// Auth transitions are generation-stamped:
// - sessionGeneration increments on every identity change; a login GET
//   may only touch the visible state for its own session generation.
// - A guest snapshot is claimed synchronously by the first identity
//   that logs in (migration generation + owner), removed from guest
//   storage at claim time, and recorded as that owner's pending
//   mutations. A later account can therefore never receive the same
//   guest summits, and a late GET completion never clears guest marks
//   made after logout (a newer guest generation).
const store = {
  visited: new Set(),
  identity: undefined, // undefined = not yet synced with auth; null = guest
  token: null,
  listeners: new Set(),
  sessionGeneration: 0,
  // Last secureStorage auth epoch seen; bumped synchronously by
  // setActiveKey/clearActiveKey even with no consumer mounted.
  authEpoch: getAuthEpoch(),
  guestGeneration: 0,
  migrationGeneration: 0,
  // identityKey -> { timer, set, token, userId } pending debounced PATCH
  pendingSaves: new Map(),
  // identityKey -> Promise chain serializing PATCHes for that identity
  writeChains: new Map(),
  // identityKey -> number of PATCHes currently in flight
  writesInFlight: new Map(),
  // identityKey -> { sessionGeneration, migrationId, ackWatermark } login GET in flight
  syncing: new Map(),
  // identityKey -> sessionGeneration whose login GET already completed
  syncedSession: new Map(),
  // Monotonic sequence stamped on every acknowledged PATCH, and the latest
  // acknowledged mutation per identity/id. A login GET captures the
  // sequence when it starts (its watermark); mutations acknowledged
  // after that point are newer than the GET snapshot, so reconciliation
  // re-applies them instead of letting the stale snapshot erase them.
  ackSequence: 0,
  acknowledged: new Map(),
  // Key-readiness gate (PR #312): a restored login renders with an
  // auth object while cacheReady is still false and no key has been
  // derived. Until both cacheReady and this account's key are ready,
  // no authenticated GET, guest migration, toggle persistence or PATCH
  // may run — epoch checks alone pass in that window (no epoch has
  // changed yet) and saveLocal would write plaintext.
  keyReady: false,
  // Identity whose transition is deferred until key readiness, with
  // its token, so cache-warm can retry it. While set, toggles are
  // blocked rather than accepted against the previous (guest) state.
  blockedIdentity: null,
  blockedToken: null,
};

function identityKey(userId) {
  return userId ? `u${userId}` : 'guest';
}

function notify() {
  store.listeners.forEach((listener) => listener());
}

function setVisited(next) {
  store.visited = next;
  notify();
}

function subscribe(listener) {
  store.listeners.add(listener);
  return () => store.listeners.delete(listener);
}

function getSnapshot() {
  return store.visited;
}

function recordAcknowledged(userId, carried) {
  if (!carried || carried.size === 0) return;
  store.ackSequence += 1;
  const key = identityKey(userId);
  let byId = store.acknowledged.get(key);
  if (!byId) { byId = new Map(); store.acknowledged.set(key, byId); }
  for (const [id, entry] of carried) byId.set(id, { on: entry.on, seq: store.ackSequence });
}

// Debounce, then send one serialized PATCH per pending intent, captured
// with exact versions when the batch fires. Each success clears only
// that version's receipt; a toggle during the batch records a newer
// version and schedules its own batch.
function scheduleSave(_set, userId, token) {
  if (!token || !userId) return;
  const key = identityKey(userId);
  const existing = store.pendingSaves.get(key);
  if (existing) clearTimeout(existing.timer);
  // Bind queued writes to the exact auth generation that scheduled
  // them. secureStorage encrypts with whichever account key is active
  // when a write lands, so a batch firing after logout would persist
  // this account's data in plaintext, and after an account switch
  // under the other account's key (PR #312 review). Cancelled/held
  // batches keep their durable receipts; the next login of the same
  // account replays them after warmCache.
  const generation = store.sessionGeneration;
  const epoch = getAuthEpoch();
  const isCurrentGeneration = () =>
    store.identity === userId &&
    store.keyReady &&
    isKeyReadyFor(userId) &&
    store.sessionGeneration === generation &&
    store.authEpoch === epoch &&
    getAuthEpoch() === epoch;
  const pendingSave = { timer: null, token, userId, generation };
  pendingSave.timer = setTimeout(() => {
    store.pendingSaves.delete(key);
    if (!isCurrentGeneration()) return;
    const batch = loadPending(userId);
    if (batch.size === 0) return;
    const chain = store.writeChains.get(key) || Promise.resolve();
    const next = chain.then(async () => {
      store.writesInFlight.set(key, (store.writesInFlight.get(key) || 0) + 1);
      try {
        for (const [id, entry] of batch) {
          // Logout/switch while queued: send nothing and keep every
          // receipt for the next same-account login to replay.
          if (!isCurrentGeneration()) break;
          // Re-read at execution time: a queued entry superseded by a
          // newer toggle (or already cleared by its own PATCH) must
          // not be sent; the newer intent has its own scheduled batch.
          const current = loadPending(userId).get(id);
          if (!current || current.version !== entry.version || current.on !== entry.on) continue;
          const ok = await patchVisitedRemote(id, entry.on, pendingSave.token);
          if (ok) {
            const carried = new Map([[id, entry]]);
            recordAcknowledged(userId, carried);
            // Clearing a receipt writes user-scoped storage; only do
            // it under the same auth generation/key. If the session
            // changed mid-flight, keep the receipt — replaying the
            // idempotent PATCH next login clears it safely.
            if (isCurrentGeneration()) clearPendingCarried(userId, carried);
            invalidateBulkCache(pendingSave.token);
          }
        }
      } finally {
        store.writesInFlight.set(key, Math.max(0, (store.writesInFlight.get(key) || 1) - 1));
      }
    });
    store.writeChains.set(key, next.catch(() => {}));
  }, DEBOUNCE_MS);
  store.pendingSaves.set(key, pendingSave);
}

// Start (or reuse) the login GET for an identity and reconcile it with
// that identity's pending mutations when it lands. Reuse matters for
// A -> guest -> A while A's first GET is still in flight: the same
// fetch is adopted by the new session generation instead of a second
// fetch racing it.
function startSync(userId, token) {
  if (!store.keyReady || !isKeyReadyFor(userId)) return;
  const key = identityKey(userId);
  const existing = store.syncing.get(key);
  if (existing) {
    existing.sessionGeneration = store.sessionGeneration;
    existing.authEpoch = getAuthEpoch();
    existing.token = token;
    return;
  }
  const sync = {
    sessionGeneration: store.sessionGeneration,
    authEpoch: getAuthEpoch(),
    migrationId: store.migrationGeneration,
    // Watermark: PATCHes acknowledged after this point postdate the GET
    // snapshot. Reusing an in-flight sync keeps the original watermark.
    ackWatermark: store.ackSequence,
    token,
  };
  store.syncing.set(key, sync);

  fetchVisitedRemote(token).then((remote) => {
    if (store.syncing.get(key) === sync) store.syncing.delete(key);
    if (!remote) {
      // Keep the optimistic local set. Pending mutations stay recorded,
      // so the next login/token-ready sync reconciles them; a toggle
      // meanwhile PATCHes only its own intent.
      return;
    }
    // Auth-generation gate: if this account logged out or another
    // account took over while the GET was in flight, secureStorage no
    // longer holds this account's key — persisting the reconciled set
    // now would write it in plaintext (logout) or under the other
    // account's key (switch), and reading pending receipts would miss
    // the encrypted cache. Drop the late result entirely; durable
    // receipts survive and the next same-account login re-GETs and
    // replays them after warmCache. (A -> guest -> A reuses this sync
    // and updates its sessionGeneration, so that path still lands.)
    if (
      store.identity !== userId ||
      !store.keyReady ||
      !isKeyReadyFor(userId) ||
      store.sessionGeneration !== sync.sessionGeneration ||
      store.authEpoch !== sync.authEpoch ||
      getAuthEpoch() !== sync.authEpoch
    ) {
      return;
    }
    store.syncedSession.set(key, sync.sessionGeneration);

    // Reconcile: remote set, then mutations acknowledged after this
    // GET began (their PATCH already succeeded, so the snapshot may
    // predate them and must not erase them), then this identity's
    // still-pending mutations (guest migration claim, pre-logout
    // debounced toggles, toggles during the fetch) on top. Pending
    // entries the remote set already satisfies are done and cleared.
    const pending = loadPending(userId);
    const merged = new Set(remote);
    const acknowledged = store.acknowledged.get(key);
    if (acknowledged) {
      for (const [id, entry] of acknowledged) {
        if (entry.seq <= sync.ackWatermark) continue;
        if (entry.on) merged.add(id); else merged.delete(id);
      }
    }
    // Never clear a receipt from GET satisfaction: the snapshot may
    // predate a contradictory older PATCH still in flight (add held,
    // newer remove pending, re-login GET still empty). Clearing the
    // remove there loses it when the add commits. Receipts clear only
    // on their own PATCH success; idempotent re-PATCH of an already
    // satisfied intent is harmless.
    for (const [id, entry] of pending) {
      if (entry.on) merged.add(id); else merged.delete(id);
    }
    const hasUnsatisfiedPending = pending.size > 0;

    saveLocal(merged, userId);
    setVisited(merged);
    // Any retained receipt gets its (idempotent) PATCH scheduled;
    // acknowledged intent with no receipt needs nothing.
    if (hasUnsatisfiedPending) {
      scheduleSave(merged, userId, sync.token);
    }
  });
}

// Move the shared store to a (possibly new) auth identity. Called from
// every hook instance's effect; idempotent for the current identity, so
// map + panel mounting together triggers exactly one transition/fetch.
function syncIdentity(userId, token, isLoggedIn, cacheReady) {
  // Only a logged-in identity may claim guest data or sync. A stale
  // user object with isLoggedIn=false is treated as guest.
  const effectiveUserId = isLoggedIn ? userId : null;

  // Fail closed until the cache is warm AND this account's encryption
  // key is derived. Defer the whole transition — identity, guest
  // migration, optimistic local read, login GET — and block toggles
  // meanwhile, so nothing is accepted against the previous state or
  // persisted in plaintext. The cacheReady effect / cache-warm event
  // retries once ready; if derivation fails, this stays blocked.
  if (effectiveUserId && (cacheReady !== true || !isKeyReadyFor(effectiveUserId))) {
    store.keyReady = false;
    store.blockedIdentity = effectiveUserId;
    store.blockedToken = token;
    return;
  }
  const wasBlockedIdentity = store.blockedIdentity;
  store.blockedIdentity = null;
  store.blockedToken = null;
  store.keyReady = Boolean(effectiveUserId);

  if (store.identity === effectiveUserId) {
    store.token = token;
    if (effectiveUserId && token) {
      // Keep a pending debounced PATCH on the freshest token, and start
      // the login sync when the token becomes ready after the identity
      // transition (or retry it after a failed GET in this session).
      const key = identityKey(effectiveUserId);
      const pendingSave = store.pendingSaves.get(key);
      if (pendingSave) pendingSave.token = token;
      const inFlightSync = store.syncing.get(key);
      if (inFlightSync) inFlightSync.token = token;
      if (!store.syncing.has(key) && store.syncedSession.get(key) !== store.sessionGeneration) {
        startSync(effectiveUserId, token);
      }
    }
    return;
  }

  const prevIdentity = store.identity;
  // Cancel the previous account's debounced batch on logout/switch:
  // its receipts stay durable for that account's next login, and no
  // queued write can land under a missing or foreign encryption key.
  if (prevIdentity) {
    const prevSave = store.pendingSaves.get(identityKey(prevIdentity));
    if (prevSave) {
      clearTimeout(prevSave.timer);
      store.pendingSaves.delete(identityKey(prevIdentity));
    }
  }
  store.sessionGeneration += 1;
  if (!effectiveUserId) store.guestGeneration += 1;

  // Claim guest summits synchronously for the first logging-in
  // identity, BEFORE switching keys and before any async GET. This
  // covers both the in-session guest -> login transition and a fresh
  // mount that is already logged in while guest data from a previous
  // session exists. A direct account switch (user A -> user B) never
  // merges A's data, and because the claimed ids leave guest storage
  // immediately, no later account can claim them again.
  let guestCapture = null;
  const capturePrevIdentity =
    wasBlockedIdentity && wasBlockedIdentity !== effectiveUserId
      ? wasBlockedIdentity
      : prevIdentity;
  if (effectiveUserId && (capturePrevIdentity === null || capturePrevIdentity === undefined)) {
    guestCapture = prevIdentity === null ? new Set(store.visited) : loadLocal(null);
    if (guestCapture.size === 0) {
      guestCapture = null;
    } else {
      store.migrationGeneration += 1;
      const remainingGuest = loadLocal(null);
      for (const id of guestCapture) {
        remainingGuest.delete(id);
        recordPending(effectiveUserId, id, true);
      }
      saveLocal(remainingGuest, null);
    }
  }

  store.identity = effectiveUserId;
  store.token = token;

  // Optimistic local view: this identity's saved set plus any claimed
  // guest summits and pending mutations, so nothing flickers away
  // while the GET is in flight.
  const optimistic = loadLocal(effectiveUserId);
  if (guestCapture) {
    for (const id of guestCapture) optimistic.add(id);
  }
  if (effectiveUserId) {
    for (const [id, entry] of loadPending(effectiveUserId)) {
      if (entry.on) optimistic.add(id); else optimistic.delete(id);
    }
  }
  setVisited(optimistic);
  if (guestCapture) saveLocal(optimistic, effectiveUserId);

  if (effectiveUserId && token) {
    startSync(effectiveUserId, token);
  }
}

function togglePeakShared(peakId) {
  // Stale closure after an unmounted logout: identity is still set but
  // the epoch signal cleared the token/key. Writing now would persist
  // this account's set in plaintext; drop the toggle instead.
  if (store.blockedIdentity) return;
  if (store.identity && (!store.token || !store.keyReady || !isKeyReadyFor(store.identity))) return;
  const id = String(peakId);
  const next = new Set(store.visited);
  if (next.has(id)) next.delete(id); else next.add(id);
  setVisited(next);
  const userId = store.identity ?? null;
  saveLocal(next, userId);
  if (userId) {
    recordPending(userId, id, next.has(id));
    if (store.token) scheduleSave(next, userId, store.token);
  }
  emitVisitedChange();
}

// No beforeunload flush: dispatching parallel per-ID PATCHes on page
// close races the backend's non-atomic read-modify-write. Durable
// pending receipts reconcile on the next login instead.

// Invalidate auth-bound work at the real key lifecycle boundary,
// independently of component mount state (PR #312 review): PeaksLayer
// and PeaksPanel can both be closed while a login GET is in flight,
// and logout/account switch then never reaches syncIdentity. The
// secureStorage epoch signal fires synchronously inside
// clearActiveKey/setActiveKey, so a late GET or queued batch from the
// previous key generation is dropped even with no consumer mounted.
// Durable pending receipts are left untouched and replay on the next
// same-account login.
subscribeAuthEpoch((epoch, kind) => {
  store.authEpoch = epoch;
  store.sessionGeneration += 1;
  for (const pending of store.pendingSaves.values()) clearTimeout(pending.timer);
  store.pendingSaves.clear();
  if (kind === 'clear') store.token = null;
});

// On initial mount with a stored login, the hook effect can start the
// login GET before AuthContext derives the key; the epoch bump above
// invalidates that GET. Once the cache is warm under the same
// identity, adopt the in-flight GET (or start a fresh one) so the
// session still syncs without waiting for a remount.
if (typeof window !== 'undefined') {
  window.addEventListener('auth:cache-warm', (event) => {
    const userId = event?.detail?.userId;
    if (!userId) return;
    // Retry a transition deferred for key readiness now that the
    // cache is warm under this account's key.
    if (store.blockedIdentity === userId && store.blockedToken) {
      syncIdentity(userId, store.blockedToken, true, true);
      return;
    }
    if (store.identity !== userId || !store.token) return;
    const key = identityKey(userId);
    if (!store.syncing.has(key) && store.syncedSession.get(key) === store.sessionGeneration) return;
    startSync(userId, store.token);
  });
}

export default function usePeaksVisited() {
  const { token, isLoggedIn, user, cacheReady } = useAuth();
  const userId = user?.id || null;
  const visited = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    syncIdentity(userId, token, isLoggedIn, cacheReady);
  }, [userId, token, isLoggedIn, cacheReady]);

  const togglePeak = useCallback((peakId) => togglePeakShared(peakId), []);
  const isSummited = useCallback(
    (peakId) => visited.has(String(peakId)),
    [visited]
  );

  return { visitedPeaks: visited, togglePeak, isSummited };
}

// Test-only: reset the module store between cases. Persisted pending
// mutations in storage intentionally survive, like a page reload.
export function __resetPeaksStoreForTests() {
  for (const pending of store.pendingSaves.values()) clearTimeout(pending.timer);
  store.visited = new Set();
  store.identity = undefined;
  store.token = null;
  store.sessionGeneration = 0;
  store.authEpoch = getAuthEpoch();
  store.guestGeneration = 0;
  store.migrationGeneration = 0;
  store.pendingSaves.clear();
  store.writeChains.clear();
  store.writesInFlight.clear();
  store.syncing.clear();
  store.syncedSession.clear();
  store.ackSequence = 0;
  store.acknowledged.clear();
  store.keyReady = false;
  store.blockedIdentity = null;
  store.blockedToken = null;
}
