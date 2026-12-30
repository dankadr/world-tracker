import { act, renderHook, waitFor } from '@testing-library/react';

let authState;
const storage = new Map();

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => authState,
}));
vi.mock('../../utils/api', () => ({ invalidateBulkCache: vi.fn() }));
vi.mock('../../utils/events', () => ({ emitVisitedChange: vi.fn() }));
const mockEpoch = vi.hoisted(() => ({ value: 0, listeners: new Set(), keyNotReadyFor: new Set() }));
function bumpMockAuthEpoch(kind) {
  mockEpoch.value += 1;
  for (const listener of [...mockEpoch.listeners]) listener(mockEpoch.value, kind);
}
vi.mock('../../utils/secureStorage', () => ({
  secureStorage: {
    getItemSync: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, value),
  },
  getAuthEpoch: () => mockEpoch.value,
  isKeyReadyFor: (userId) => !mockEpoch.keyNotReadyFor.has(String(userId)),
  subscribeAuthEpoch: (listener) => {
    mockEpoch.listeners.add(listener);
    return () => mockEpoch.listeners.delete(listener);
  },
  // Simulate AuthContext calling the real clearActiveKey/setActiveKey
  // while no peaks consumer is mounted.
  __clearActiveKeyForTests: () => bumpMockAuthEpoch('clear'),
  __setActiveKeyForTests: () => bumpMockAuthEpoch('set'),
  __setKeyNotReadyForTests: (userId) => mockEpoch.keyNotReadyFor.add(String(userId)),
  __setKeyReadyForTests: (userId) => mockEpoch.keyNotReadyFor.delete(String(userId)),
}));

import usePeaksVisited, { __resetPeaksStoreForTests } from '../usePeaksVisited';
import {
  __clearActiveKeyForTests,
  __setActiveKeyForTests,
  __setKeyNotReadyForTests,
  __setKeyReadyForTests,
} from '../../utils/secureStorage';

const guest = { token: null, isLoggedIn: false, user: null, cacheReady: true };
const asUser = (id) => ({ token: `token-${id}`, isLoggedIn: true, user: { id }, cacheReady: true });

function mockFetch(remoteRegions) {
  global.fetch = vi.fn(async (url, options = {}) => {
    if ((options.method || 'GET') === 'GET') {
      return { ok: true, json: async () => ({ regions: remoteRegions }) };
    }
    return { ok: true, json: async () => ({}) };
  });
  return global.fetch;
}

function patchBodies(fetchMock) {
  return fetchMock.mock.calls
    .filter(([, options]) => options?.method === 'PATCH')
    .map(([, options]) => { const b = JSON.parse(options.body); return [b.region, b.action]; });
}
function putCount(fetchMock) {
  return fetchMock.mock.calls.filter(([, o]) => o?.method === 'PUT').length;
}

function pendingIds(userId) {
  const raw = storage.get(`swiss-tracker-u${userId}-visited-peaks-pending`);
  return raw ? Object.keys(JSON.parse(raw)).sort() : [];
}

describe('usePeaksVisited shared store', () => {
  beforeEach(() => {
    storage.clear();
    mockEpoch.keyNotReadyFor.clear();
    __resetPeaksStoreForTests();
    authState = guest;
    mockFetch([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('map and panel instances share state and persisted set', () => {
    const map = renderHook(() => usePeaksVisited());
    const panel = renderHook(() => usePeaksVisited());

    act(() => map.result.current.togglePeak('everest'));
    expect(panel.result.current.isSummited('everest')).toBe(true);

    act(() => panel.result.current.togglePeak('k2'));
    expect(map.result.current.isSummited('k2')).toBe(true);
    expect([...map.result.current.visitedPeaks].sort()).toEqual(['everest', 'k2']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks')).sort())
      .toEqual(['everest', 'k2']);
  });

  it('authenticated toggles from both surfaces persist as per-ID PATCHes', async () => {
    authState = asUser(1);
    const fetchMock = mockFetch([]);
    const map = renderHook(() => usePeaksVisited());
    const panel = renderHook(() => usePeaksVisited());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1)); // one shared GET

    act(() => map.result.current.togglePeak('everest'));
    act(() => panel.result.current.togglePeak('k2'));

    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add'], ['k2', 'add']]), {
      timeout: 3000,
    });
  });

  it('guest summits merge into a nonempty remote set on login', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest'));

    const fetchMock = mockFetch(['k2']);
    authState = asUser(1);
    rerender();

    await waitFor(() =>
      expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2'])
    );
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
    // Guest copy cleared so it cannot merge into another account later.
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);
  });

  it('guest summits merge into an empty remote set on login', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest'));

    mockFetch([]);
    authState = asUser(1);
    rerender();

    await waitFor(() => expect([...result.current.visitedPeaks]).toEqual(['everest']));
  });

  it('logout isolates data and account switch does not merge the previous user', async () => {
    authState = asUser(1);
    mockFetch(['everest']);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    await waitFor(() => expect(result.current.isSummited('everest')).toBe(true));

    authState = guest;
    rerender();
    await waitFor(() => expect(result.current.visitedPeaks.size).toBe(0));

    mockFetch(['k2']);
    authState = asUser(2);
    rerender();
    await waitFor(() => expect([...result.current.visitedPeaks]).toEqual(['k2']));
  });

  it('toggles during the login fetch are not clobbered when it resolves', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // guest

    let resolveGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    authState = asUser(1);
    rerender();
    act(() => result.current.togglePeak('k2')); // during fetch
    act(() => result.current.togglePeak('everest')); // un-toggle guest peak during fetch

    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['annapurna'] }) });
    });

    await waitFor(() =>
      expect([...result.current.visitedPeaks].sort()).toEqual(['annapurna', 'k2'])
    );
  });

  it('guest migration claimed by A is not copied into B when both GETs are delayed', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // guest

    const resolveGets = [];
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGets.push(resolve); });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    rerender(); // A GET pending, guest snapshot claimed by A
    authState = guest;
    rerender();
    authState = asUser(2);
    rerender(); // B GET pending
    expect(resolveGets).toHaveLength(2);

    await act(async () => {
      resolveGets[0]({ ok: true, json: async () => ({ regions: [] }) });
      resolveGets[1]({ ok: true, json: async () => ({ regions: [] }) });
    });

    // Everest is claimed by A only; B stays empty. A's late GET lands
    // under B's session, so it must not persist or PATCH anything —
    // the receipt is retained for A's next login.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(patchBodies(fetchMock)).toEqual([]);
    expect(result.current.visitedPeaks.size).toBe(0);
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks'))).toEqual(['everest']);
    expect(pendingIds(1)).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);

    // A logs back in: fresh GET reconciles and replays the receipt.
    authState = asUser(1);
    rerender();
    expect(resolveGets).toHaveLength(3);
    await act(async () => {
      resolveGets[2]({ ok: true, json: async () => ({ regions: [] }) });
    });
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    expect(pendingIds(1)).toEqual([]);
  });

  it('late A GET does not erase guest marks made after logout', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // guest

    let resolveGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    rerender(); // A GET pending
    authState = guest;
    rerender();
    act(() => result.current.togglePeak('k2')); // new guest generation

    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: [] }) });
    });

    // Late A GET after logout writes nothing and sends no PATCH;
    // A's receipt is retained for its next login.
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(patchBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['everest']);
    expect([...result.current.visitedPeaks]).toEqual(['k2']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual(['k2']);
  });

  it('pending debounced change survives A -> guest -> A with a stale GET', async () => {
    let getCount = 0;
    let resolveSecondGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        getCount += 1;
        if (getCount === 1) {
          return Promise.resolve({ ok: true, json: async () => ({ regions: [] }) });
        }
        return new Promise((resolve) => { resolveSecondGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    await waitFor(() => expect(getCount).toBe(1));
    act(() => result.current.togglePeak('everest')); // debounced PATCH pending

    authState = guest;
    rerender();
    authState = asUser(1);
    rerender(); // stale GET [] pending, PATCH has not landed
    expect(getCount).toBe(2);

    await act(async () => {
      resolveSecondGet({ ok: true, json: async () => ({ regions: [] }) });
    });

    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
  });

  it('guest claim waits for token readiness, then syncs once', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // guest

    const fetchMock = mockFetch([]);
    authState = { token: null, isLoggedIn: true, user: { id: 1 }, cacheReady: true };
    rerender();
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    authState = asUser(1);
    rerender();
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
  });

  it('pending mutation persisted across a reload reconciles on next login', async () => {
    authState = asUser(1);
    mockFetch([]);
    const first = renderHook(() => usePeaksVisited());
    await waitFor(() => expect(global.fetch).toHaveBeenCalledTimes(1));
    act(() => first.result.current.togglePeak('everest')); // debounce pending
    first.unmount();
    __resetPeaksStoreForTests(); // page close before the debounce fires

    const fetchMock = mockFetch([]);
    const second = renderHook(() => usePeaksVisited());
    await waitFor(() => expect([...second.result.current.visitedPeaks]).toEqual(['everest']));
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
  });

  it('stale login GET does not erase a mutation acknowledged after it began', async () => {
    vi.useFakeTimers();
    let resolveGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    const { result } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest'));

    // Debounced PATCH lands and is acknowledged while the GET is pending;
    // its pending receipt is cleared.
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]);
    expect(pendingIds(1)).toEqual([]);

    // The older GET snapshot now resolves empty. It must not rewind
    // visible or local state, and the next PATCH must not remove Everest.
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: [] }) });
    });
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks'))).toEqual(['everest']);

    act(() => result.current.togglePeak('k2'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add'], ['k2', 'add']]);
  });

  it('failed PATCH keeps its receipt and reload reconciles it', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: true, json: async () => ({ regions: ['k2'] }) });
      }
      return Promise.resolve({ ok: false, status: 500, json: async () => ({}) });
    });
    authState = asUser(1);
    const first = renderHook(() => usePeaksVisited());
    await act(async () => {});
    act(() => first.result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(global.fetch)).toEqual([['everest', 'add']]);
    expect(pendingIds(1)).toEqual(['everest']);
    first.unmount();
    __resetPeaksStoreForTests();
    vi.useRealTimers();
    const reloadFetch = mockFetch(['k2']);
    const second = renderHook(() => usePeaksVisited());
    await waitFor(() =>
      expect([...second.result.current.visitedPeaks].sort()).toEqual(['everest', 'k2'])
    );
    await waitFor(
      () => expect(patchBodies(reloadFetch)).toEqual([['everest', 'add']]),
      { timeout: 3000 }
    );
    expect(putCount(reloadFetch)).toBe(0);
  });

  it('toggle before delayed login GET PATCHes only its ID, remote-only record survives', async () => {
    vi.useFakeTimers();
    let resolveGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // baseline unknown, server has k2
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]);
    expect(putCount(fetchMock)).toBe(0);
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['k2'] }) });
    });
    expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2']);
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks')).sort())
      .toEqual(['everest', 'k2']);
  });

  it('toggle after failed login GET PATCHes only its ID', async () => {
    vi.useFakeTimers();
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: false, status: 503, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result } = renderHook(() => usePeaksVisited());
    await act(async () => {});
    act(() => result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]);
    expect(putCount(fetchMock)).toBe(0);
    expect(pendingIds(1)).toEqual([]);
  });

  it('old debounced intent after re-login does not delete a new server record', async () => {
    vi.useFakeTimers();
    let server = [];
    global.fetch = vi.fn(async (url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return { ok: true, json: async () => ({ regions: [...server] }) };
      }
      const body = JSON.parse(options.body);
      if (options.method === 'PATCH') {
        if (body.action === 'add' && !server.includes(body.region)) server.push(body.region);
        if (body.action === 'remove') server = server.filter((id) => id !== body.region);
      }
      if (options.method === 'PUT') server = [...body.regions];
      return { ok: true, json: async () => ({ regions: [...server] }) };
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    await act(async () => {});
    act(() => result.current.togglePeak('everest')); // debounce pending
    authState = guest;
    rerender();
    server = ['everest', 'k2']; // another client adds K2 meanwhile
    authState = asUser(1);
    rerender(); // GET establishes [everest,k2], clears Everest receipt
    await act(async () => {});
    expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2']);
    // Old debounce timer now fires: it must not send a stale full set.
    await act(async () => { await vi.advanceTimersByTimeAsync(900); });
    expect(putCount(fetchMock)).toBe(0);
    expect(server.sort()).toEqual(['everest', 'k2']);
    expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2']);
  });

  it('re-login GET never clears a remove receipt while older add PATCH is in flight', async () => {
    vi.useFakeTimers();
    let server = [];
    let resolveAdd;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: true, json: async () => ({ regions: [...server] }) });
      }
      const body = JSON.parse(options.body);
      if (body.action === 'add') {
        // Held in flight; commits only when resolved below.
        return new Promise((resolve) => {
          resolveAdd = () => {
            if (!server.includes(body.region)) server.push(body.region);
            resolve({ ok: true, json: async () => ({}) });
          };
        });
      }
      server = server.filter((id) => id !== body.region);
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    await act(async () => {}); // login GET []
    act(() => result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]); // in flight
    act(() => result.current.togglePeak('everest')); // newer remove intent
    expect(pendingIds(1)).toEqual(['everest']);
    authState = guest;
    rerender();
    authState = asUser(1);
    rerender(); // re-login GET still [] (add not committed)
    await act(async () => {});
    // GET must not clear the remove receipt.
    expect(pendingIds(1)).toEqual(['everest']);
    await act(async () => { resolveAdd(); }); // old add commits
    expect(server).toEqual(['everest']);
    expect(pendingIds(1)).toEqual(['everest']); // remove receipt survives
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add'], ['everest', 'remove']]);
    expect(server).toEqual([]);
    expect(pendingIds(1)).toEqual([]);
    expect(putCount(fetchMock)).toBe(0);
  });

  it('queued batch skips an entry superseded before execution', async () => {
    vi.useFakeTimers();
    let resolveFirst;
    let first = true;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: true, json: async () => ({ regions: [] }) });
      }
      if (first) {
        first = false;
        return new Promise((resolve) => {
          resolveFirst = () => resolve({ ok: true, json: async () => ({}) });
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result } = renderHook(() => usePeaksVisited());
    await act(async () => {});
    act(() => result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); }); // add held
    act(() => result.current.togglePeak('k2'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); }); // batch queued
    act(() => result.current.togglePeak('k2')); // supersede with remove
    await act(async () => { resolveFirst(); }); // queued [k2 add] must skip
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add'], ['k2', 'remove']]);
    expect(pendingIds(1)).toEqual([]);
  });

  it('late GET after logout does not overwrite account storage; re-login replays', async () => {
    vi.useFakeTimers();
    let resolveGet;
    let getCount = 0;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        getCount += 1;
        if (getCount === 1) {
          return new Promise((resolve) => { resolveGet = resolve; });
        }
        return Promise.resolve({ ok: true, json: async () => ({ regions: ['k2'] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    storage.set('swiss-tracker-u1-visited-peaks', JSON.stringify(['everest']));
    authState = asUser(1);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('annapurna')); // receipt + debounce
    authState = guest;
    rerender(); // logout cancels debounce, drops encryption key
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['k2'] }) });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    // Nothing persisted under no key, nothing sent, receipt retained.
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks')).sort())
      .toEqual(['annapurna', 'everest']);
    expect(patchBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['annapurna']);
    // Same account returns: GET reconciles, receipt replays and clears.
    authState = asUser(1);
    rerender();
    await act(async () => {});
    expect([...result.current.visitedPeaks].sort()).toEqual(['annapurna', 'k2']);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['annapurna', 'add']]);
    expect(pendingIds(1)).toEqual([]);
  });

  it('PATCH completing after logout keeps its receipt for next login', async () => {
    vi.useFakeTimers();
    let resolvePatch;
    let patchCount = 0;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: true, json: async () => ({ regions: [] }) });
      }
      patchCount += 1;
      if (patchCount === 1) {
        return new Promise((resolve) => {
          resolvePatch = () => resolve({ ok: true, json: async () => ({}) });
        });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    authState = asUser(1);
    const { result, rerender } = renderHook(() => usePeaksVisited());
    await act(async () => {});
    act(() => result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); }); // PATCH held
    authState = guest;
    rerender();
    await act(async () => { resolvePatch(); }); // succeeds after logout
    // Receipt not cleared under a missing/foreign key.
    expect(pendingIds(1)).toEqual(['everest']);
    authState = asUser(1);
    rerender();
    await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['everest', 'add'], ['everest', 'add']]);
    expect(pendingIds(1)).toEqual([]);
  });


  it('unmounted logout: late GET writes nothing; re-login replays receipt', async () => {
    vi.useFakeTimers();
    let resolveGet;
    let getCount = 0;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        getCount += 1;
        if (getCount === 1) {
          return new Promise((resolve) => { resolveGet = resolve; });
        }
        return Promise.resolve({ ok: true, json: async () => ({ regions: ['k2'] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    storage.set('swiss-tracker-u1-visited-peaks', JSON.stringify(['everest']));
    authState = asUser(1);
    const first = renderHook(() => usePeaksVisited());
    act(() => first.result.current.togglePeak('annapurna')); // receipt + debounce
    // Both consumers close, THEN logout clears the key. No effect runs
    // syncIdentity; only the secureStorage epoch signal can invalidate.
    first.unmount();
    act(() => __clearActiveKeyForTests());
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['k2'] }) });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    // No plaintext overwrite of account storage, no PATCH, receipt kept.
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks')).sort())
      .toEqual(['annapurna', 'everest']);
    expect(patchBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['annapurna']);
    // Same account returns and remounts: GET reconciles, receipt replays.
    act(() => __setActiveKeyForTests());
    const second = renderHook(() => usePeaksVisited());
    await act(async () => {});
    expect([...second.result.current.visitedPeaks].sort()).toEqual(['annapurna', 'k2']);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(patchBodies(fetchMock)).toEqual([['annapurna', 'add']]);
    expect(pendingIds(1)).toEqual([]);
  });

  it('unmounted account switch: late A GET writes neither A nor B storage', async () => {
    vi.useFakeTimers();
    let resolveGet;
    let getCount = 0;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        getCount += 1;
        if (getCount === 1) {
          return new Promise((resolve) => { resolveGet = resolve; });
        }
        return Promise.resolve({ ok: true, json: async () => ({ regions: ['k2'] }) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;
    storage.set('swiss-tracker-u1-visited-peaks', JSON.stringify(['everest']));
    authState = asUser(1);
    const first = renderHook(() => usePeaksVisited());
    act(() => first.result.current.togglePeak('annapurna'));
    first.unmount();
    // Logout A, login B (new key) — all while unmounted.
    act(() => __clearActiveKeyForTests());
    act(() => __setActiveKeyForTests());
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['k2'] }) });
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks')).sort())
      .toEqual(['annapurna', 'everest']);
    expect(storage.has('swiss-tracker-u2-visited-peaks')).toBe(false);
    expect(patchBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['annapurna']);
    // Mounting as B syncs B only; A's receipt stays for A's next login.
    authState = asUser(2);
    const second = renderHook(() => usePeaksVisited());
    await act(async () => {});
    expect([...second.result.current.visitedPeaks]).toEqual(['k2']);
    expect(pendingIds(1)).toEqual(['annapurna']);
  });

  it('restored login before key derivation: no GET, migration, toggle or plaintext write until ready', async () => {
    // Guest summit waiting to migrate.
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest'));
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual(['everest']);

    // Restored login: auth object present, cacheReady=false, key not
    // yet derived. GET would resolve immediately with ['k2'].
    const fetchMock = mockFetch(['k2']);
    __setKeyNotReadyForTests(1);
    authState = { ...asUser(1), cacheReady: false };
    rerender();
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });

    // Fail closed: no authenticated read, no guest claim, no
    // user-scoped storage write at all (plaintext or otherwise).
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual(['everest']);
    expect(storage.has('swiss-tracker-u1-visited-peaks')).toBe(false);
    expect(storage.has('swiss-tracker-u1-visited-peaks-pending')).toBe(false);

    // Toggle during key change is not accepted against guest state.
    act(() => result.current.togglePeak('k2'));
    expect(result.current.isSummited('k2')).toBe(false);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual(['everest']);

    // Key derived + cache warm: transition retries, GET reconciles,
    // guest summit migrates and replays as a PATCH.
    __setKeyReadyForTests(1);
    authState = asUser(1);
    rerender();
    await waitFor(() =>
      expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2'])
    );
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);
    await waitFor(() => expect(patchBodies(fetchMock)).toEqual([['everest', 'add']]), {
      timeout: 3000,
    });
  });

  it('key derivation failure keeps authenticated peaks blocked', async () => {
    const fetchMock = mockFetch(['everest']);
    __setKeyNotReadyForTests(1);
    // cacheReady never flips true when derivation fails (AuthContext).
    authState = { ...asUser(1), cacheReady: false };
    const { result } = renderHook(() => usePeaksVisited());
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    act(() => result.current.togglePeak('everest'));
    expect(fetchMock).not.toHaveBeenCalled();
    expect(result.current.visitedPeaks.size).toBe(0);
    expect(storage.has('swiss-tracker-u1-visited-peaks')).toBe(false);
  });
});
