import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useAuth } from '../context/AuthContext';
import { invalidateBulkCache } from '../utils/api';
import { emitVisitedChange } from '../utils/events';
import { secureStorage } from '../utils/secureStorage';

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
// close, failed PUT) is reconciled on the next login GET instead of
// being overwritten by a stale remote set. An entry is cleared only
// when a PUT carrying that exact version succeeds, or when a GET shows
// the remote set already satisfies it.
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

// Clear entries a successful PUT carried, unless a newer mutation of
// the same id replaced the entry while the PUT was in flight.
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

async function saveVisitedRemote(set, token) {
  try {
    const res = await fetch(`/api/visited/${TRACKER_ID}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ regions: [...set] }),
      // Let an in-flight write finish even if the page closes, so the
      // beforeunload flush never has to race an older full-set PUT.
      keepalive: true,
    });
    if (!res.ok) {
      console.error(`saveVisitedRemote PUT failed: ${res.status}`);
      return false;
    }
    return true;
  } catch (err) {
    console.error('saveVisitedRemote network error:', err);
    return false;
  }
}

// --------------- shared store ---------------
// PeaksLayer (map) and PeaksPanel (sidebar) both consume this hook. They
// MUST share one state and one persistence owner: with per-component state,
// a toggle on one surface was invisible to the other and its debounced
// full-set PUT overwrote the first surface's summits (PR #312 review).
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
  guestGeneration: 0,
  migrationGeneration: 0,
  // identityKey -> { timer, set, token, userId } pending debounced PUT
  pendingSaves: new Map(),
  // identityKey -> Promise chain serializing PUTs for that identity
  writeChains: new Map(),
  // identityKey -> number of PUTs currently in flight
  writesInFlight: new Map(),
  // identityKey -> { sessionGeneration, migrationId, ackWatermark } login GET in flight
  syncing: new Map(),
  // identityKey -> sessionGeneration whose login GET already completed
  syncedSession: new Map(),
  // Monotonic sequence stamped on every acknowledged PUT, and the latest
  // acknowledged mutation per identity/id. A login GET captures the
  // sequence when it starts (its watermark); mutations acknowledged
  // after that point are newer than the GET snapshot, so reconciliation
  // re-applies them instead of letting the stale snapshot erase them.
  ackSequence: 0,
  acknowledged: new Map(),
  // identityKeys with an established server baseline for the current
  // login session (a successful GET). A full-set PUT from an optimistic
  // local view before that baseline exists can delete server records
  // the client has never seen (empty cache, delayed/failed login GET),
  // so writes are gated on this; pending receipts retain the intent
  // until the GET lands and the merged set can be PUT safely.
  baselineKnown: new Set(),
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

// Bind a PUT body to the exact pending-mutation versions it carries,
// captured when the save is scheduled. Capturing at execution time is
// wrong for a queued PUT: mutations recorded while it waited behind an
// older PUT are not in its body, yet would be acknowledged (receipt
// cleared) when it succeeds, then lost if their own PUT fails. The
// consistency filter additionally drops any entry this body contradicts.
function snapshotCarried(set, userId) {
  const carried = new Map();
  for (const [id, entry] of loadPending(userId)) {
    if (entry.on === set.has(id)) carried.set(id, entry);
  }
  return carried;
}

function recordAcknowledged(userId, carried) {
  if (!carried || carried.size === 0) return;
  store.ackSequence += 1;
  const key = identityKey(userId);
  let byId = store.acknowledged.get(key);
  if (!byId) {
    byId = new Map();
    store.acknowledged.set(key, byId);
  }
  for (const [id, entry] of carried) {
    byId.set(id, { on: entry.on, seq: store.ackSequence });
  }
}

function scheduleSave(set, userId, token) {
  if (!token || !userId) return;
  const key = identityKey(userId);
  // No server baseline yet this session: never send an incomplete
  // full replacement. The pending receipts keep the intent; the login
  // GET (or its retry) reconciles and schedules the merged set.
  if (!store.baselineKnown.has(key)) return;
  const existing = store.pendingSaves.get(key);
  if (existing) clearTimeout(existing.timer);
  const pendingSave = { timer: null, set, token, userId, carried: snapshotCarried(set, userId) };
  const timer = setTimeout(() => {
    store.pendingSaves.delete(key);
    const chain = store.writeChains.get(key) || Promise.resolve();
    const next = chain.then(async () => {
      // Baseline may have been invalidated (logout/login) while this
      // PUT was debounced/queued; skip it and keep the receipts for
      // the fresh GET reconciliation instead of writing blind.
      if (!store.baselineKnown.has(key)) return;
      store.writesInFlight.set(key, (store.writesInFlight.get(key) || 0) + 1);
      try {
        const ok = await saveVisitedRemote(set, pendingSave.token);
        if (ok) {
          recordAcknowledged(userId, pendingSave.carried);
          clearPendingCarried(userId, pendingSave.carried);
          invalidateBulkCache(pendingSave.token);
        }
      } finally {
        store.writesInFlight.set(key, Math.max(0, (store.writesInFlight.get(key) || 1) - 1));
      }
    });
    // Keep the chain alive even if one write fails.
    store.writeChains.set(key, next.catch(() => {}));
  }, DEBOUNCE_MS);
  pendingSave.timer = timer;
  store.pendingSaves.set(key, pendingSave);
}

// Start (or reuse) the login GET for an identity and reconcile it with
// that identity's pending mutations when it lands. Reuse matters for
// A -> guest -> A while A's first GET is still in flight: the same
// fetch is adopted by the new session generation instead of a second
// fetch racing it.
function startSync(userId, token) {
  const key = identityKey(userId);
  const existing = store.syncing.get(key);
  if (existing) {
    existing.sessionGeneration = store.sessionGeneration;
    existing.token = token;
    return;
  }
  const sync = {
    sessionGeneration: store.sessionGeneration,
    migrationId: store.migrationGeneration,
    // Watermark: PUTs acknowledged after this point postdate the GET
    // snapshot. Reusing an in-flight sync keeps the original watermark.
    ackWatermark: store.ackSequence,
    token,
  };
  store.syncing.set(key, sync);

  fetchVisitedRemote(token).then((remote) => {
    if (store.syncing.get(key) === sync) store.syncing.delete(key);
    if (!remote) {
      // No baseline was established: keep the optimistic local set and
      // the pending receipts, and keep full-set PUTs gated. A toggle
      // retries the GET; the next successful sync reconciles and PUTs
      // the merged set, so server records are never overwritten blind.
      store.baselineKnown.delete(key);
      return;
    }
    store.baselineKnown.add(key);
    store.syncedSession.set(key, sync.sessionGeneration);

    // Reconcile: remote set, then mutations acknowledged after this
    // GET began (their PUT already succeeded, so the snapshot may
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
    // Satisfaction is judged against the effective server state
    // (snapshot + post-watermark acknowledgements), not the raw
    // snapshot: a pending removal is not done just because a stale
    // snapshot lacks an id an acknowledged PUT has since added.
    const effectiveRemote = new Set(merged);
    const satisfied = new Map();
    let hasUnsatisfiedPending = false;
    for (const [id, entry] of pending) {
      if (effectiveRemote.has(id) === entry.on) satisfied.set(id, entry);
      else hasUnsatisfiedPending = true;
      if (entry.on) merged.add(id); else merged.delete(id);
    }
    if (satisfied.size > 0) clearPendingCarried(userId, satisfied);

    // Always persist the owner's reconciled set, even if they logged
    // out during the fetch: the migration/mutations belong to them.
    saveLocal(merged, userId);
    // Visible state only for the exact session that asked: a logout or
    // account switch during the fetch must not leak or clobber data,
    // and a stale GET from an older session of the same account must
    // not overwrite the newer session's view.
    if (store.identity === userId && store.sessionGeneration === sync.sessionGeneration) {
      setVisited(merged);
    }
    // Only unsatisfied pending mutations need a new PUT. A merged set
    // that differs from the snapshot solely by already-acknowledged
    // mutations is already on the server; re-PUTting the stale-based
    // merge could overwrite newer remote state for no benefit.
    if (hasUnsatisfiedPending) {
      scheduleSave(merged, userId, sync.token);
    }
  });
}

// Move the shared store to a (possibly new) auth identity. Called from
// every hook instance's effect; idempotent for the current identity, so
// map + panel mounting together triggers exactly one transition/fetch.
function syncIdentity(userId, token, isLoggedIn) {
  // Only a logged-in identity may claim guest data or sync. A stale
  // user object with isLoggedIn=false is treated as guest.
  const effectiveUserId = isLoggedIn ? userId : null;

  if (store.identity === effectiveUserId) {
    store.token = token;
    if (effectiveUserId && token) {
      // Keep a pending debounced PUT on the freshest token, and start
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
  store.sessionGeneration += 1;
  if (!effectiveUserId) store.guestGeneration += 1;
  // A new login session must re-establish its server baseline before
  // any full-set PUT, even if a previous session synced successfully.
  if (effectiveUserId) store.baselineKnown.delete(identityKey(effectiveUserId));

  // Claim guest summits synchronously for the first logging-in
  // identity, BEFORE switching keys and before any async GET. This
  // covers both the in-session guest -> login transition and a fresh
  // mount that is already logged in while guest data from a previous
  // session exists. A direct account switch (user A -> user B) never
  // merges A's data, and because the claimed ids leave guest storage
  // immediately, no later account can claim them again.
  let guestCapture = null;
  if (effectiveUserId && (prevIdentity === null || prevIdentity === undefined)) {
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
  const id = String(peakId);
  const next = new Set(store.visited);
  if (next.has(id)) next.delete(id); else next.add(id);
  setVisited(next);
  const userId = store.identity ?? null;
  saveLocal(next, userId);
  if (userId) {
    recordPending(userId, id, next.has(id));
    if (store.token) {
      if (store.baselineKnown.has(identityKey(userId))) {
        scheduleSave(next, userId, store.token);
      } else if (!store.syncing.has(identityKey(userId))) {
        // Baseline GET failed earlier (or token arrived without one):
        // retry the read instead of PUTting an incomplete full set.
        // Its completion reconciles the receipts and schedules the PUT.
        startSync(userId, store.token);
      }
    }
  }
  emitVisitedChange();
}

// Flush pending debounced saves on page close (registered once). If a
// PUT for the same identity is already in flight, do NOT send a second
// full-set PUT racing it: the in-flight write is keepalive, and the
// persisted pending mutations reconcile on the next login instead.
if (typeof window !== 'undefined' && !window.__peaksFlushRegistered) {
  window.__peaksFlushRegistered = true;
  window.addEventListener('beforeunload', () => {
    for (const [key, pending] of store.pendingSaves) {
      clearTimeout(pending.timer);
      if (!store.writesInFlight.get(key) && store.baselineKnown.has(key)) {
        fetch(`/api/visited/${TRACKER_ID}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pending.token}` },
          body: JSON.stringify({ regions: [...pending.set] }),
          keepalive: true,
        });
      }
      store.pendingSaves.delete(key);
    }
  });
}

export default function usePeaksVisited() {
  const { token, isLoggedIn, user } = useAuth();
  const userId = user?.id || null;
  const visited = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => {
    syncIdentity(userId, token, isLoggedIn);
  }, [userId, token, isLoggedIn]);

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
  store.guestGeneration = 0;
  store.migrationGeneration = 0;
  store.pendingSaves.clear();
  store.writeChains.clear();
  store.writesInFlight.clear();
  store.syncing.clear();
  store.syncedSession.clear();
  store.ackSequence = 0;
  store.acknowledged.clear();
  store.baselineKnown.clear();
}
