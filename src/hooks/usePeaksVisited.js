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
    });
    if (!res.ok) console.error(`saveVisitedRemote PUT failed: ${res.status}`);
  } catch (err) { console.error('saveVisitedRemote network error:', err); }
}

// --------------- shared store ---------------
// PeaksLayer (map) and PeaksPanel (sidebar) both consume this hook. They
// MUST share one state and one persistence owner: with per-component state,
// a toggle on one surface was invisible to the other and its debounced
// full-set PUT overwrote the first surface's summits (PR #312 review).
// So the state lives in this module-level store; every hook instance
// subscribes to the same snapshot, and writes are debounced + serialized
// per identity here, not per component.
const store = {
  visited: new Set(),
  identity: undefined, // undefined = not yet synced with auth; null = guest
  token: null,
  listeners: new Set(),
  // identityKey -> { timer, set, token } pending debounced PUT
  pendingSaves: new Map(),
  // identityKey -> Promise chain serializing PUTs for that identity
  writeChains: new Map(),
  // identityKey -> { guestCapture, dirty: Map<id, boolean> } while the
  // login GET is in flight, so toggles made during the fetch are not
  // clobbered when it resolves.
  syncing: new Map(),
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

function scheduleSave(set, userId, token) {
  if (!token) return;
  const key = identityKey(userId);
  const existing = store.pendingSaves.get(key);
  if (existing) clearTimeout(existing.timer);
  const timer = setTimeout(() => {
    store.pendingSaves.delete(key);
    const chain = store.writeChains.get(key) || Promise.resolve();
    const next = chain.then(async () => {
      await saveVisitedRemote(set, token);
      invalidateBulkCache(token);
    });
    // Keep the chain alive even if one write fails.
    store.writeChains.set(key, next.catch(() => {}));
  }, DEBOUNCE_MS);
  store.pendingSaves.set(key, { timer, set, token });
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const value of a) if (!b.has(value)) return false;
  return true;
}

// Move the shared store to a (possibly new) auth identity. Called from
// every hook instance's effect; idempotent for the current identity, so
// map + panel mounting together triggers exactly one transition/fetch.
function syncIdentity(userId, token, isLoggedIn) {
  if (store.identity === userId) {
    store.token = token;
    return;
  }
  const prevIdentity = store.identity;
  // Capture guest summits BEFORE switching keys. This covers both the
  // in-session guest -> login transition and a fresh mount that is
  // already logged in while guest data from a previous session exists.
  // A direct account switch (user A -> user B) never merges A's data.
  let guestCapture = null;
  if (userId && (prevIdentity === null || prevIdentity === undefined)) {
    guestCapture = prevIdentity === null ? new Set(store.visited) : loadLocal(null);
    if (guestCapture.size === 0) guestCapture = null;
  }

  store.identity = userId;
  store.token = token;

  // Optimistic local view: this identity's saved set plus any captured
  // guest summits, so nothing flickers away while the GET is in flight.
  const local = loadLocal(userId);
  const optimistic = guestCapture ? new Set([...local, ...guestCapture]) : local;
  setVisited(optimistic);
  if (guestCapture) saveLocal(optimistic, userId);

  if (!isLoggedIn || !token || !userId) return;

  const key = identityKey(userId);
  if (store.syncing.has(key)) return;
  const sync = { guestCapture, dirty: new Map() };
  store.syncing.set(key, sync);

  fetchVisitedRemote(token).then((remote) => {
    store.syncing.delete(key);
    if (!remote) return; // keep the optimistic local set; next toggle PUTs it
    // Merge policy: union of server set and captured guest summits,
    // with any toggles made during the fetch applied on top.
    const merged = new Set(remote);
    if (sync.guestCapture) {
      for (const id of sync.guestCapture) merged.add(id);
    }
    for (const [id, on] of sync.dirty) {
      if (on) merged.add(id); else merged.delete(id);
    }
    // Only touch the visible state if this identity is still active;
    // a logout/account switch during the fetch must not leak data.
    if (store.identity === userId) {
      setVisited(merged);
    }
    saveLocal(merged, userId);
    if (sync.guestCapture) {
      // Guest data is merged now; clear it so it cannot be re-merged
      // into a different account later.
      saveLocal(new Set(), null);
    }
    if (!setsEqual(merged, remote)) {
      scheduleSave(merged, userId, token);
    }
  });
}

function togglePeakShared(peakId) {
  const id = String(peakId);
  const next = new Set(store.visited);
  if (next.has(id)) next.delete(id); else next.add(id);
  setVisited(next);
  const userId = store.identity ?? null;
  saveLocal(next, userId);
  const sync = store.syncing.get(identityKey(userId));
  if (sync) sync.dirty.set(id, next.has(id));
  if (userId && store.token) {
    scheduleSave(next, userId, store.token);
  }
  emitVisitedChange();
}

// Flush pending debounced saves on page close (registered once).
if (typeof window !== 'undefined' && !window.__peaksFlushRegistered) {
  window.__peaksFlushRegistered = true;
  window.addEventListener('beforeunload', () => {
    for (const [key, pending] of store.pendingSaves) {
      clearTimeout(pending.timer);
      fetch(`/api/visited/${TRACKER_ID}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${pending.token}` },
        body: JSON.stringify({ regions: [...pending.set] }),
        keepalive: true,
      });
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

// Test-only: reset the module store between cases.
export function __resetPeaksStoreForTests() {
  for (const pending of store.pendingSaves.values()) clearTimeout(pending.timer);
  store.visited = new Set();
  store.identity = undefined;
  store.token = null;
  store.pendingSaves.clear();
  store.writeChains.clear();
  store.syncing.clear();
}
