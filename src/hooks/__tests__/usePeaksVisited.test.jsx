import { act, renderHook, waitFor } from '@testing-library/react';

let authState;
const storage = new Map();

vi.mock('../../context/AuthContext', () => ({
  useAuth: () => authState,
}));
vi.mock('../../utils/api', () => ({ invalidateBulkCache: vi.fn() }));
vi.mock('../../utils/events', () => ({ emitVisitedChange: vi.fn() }));
vi.mock('../../utils/secureStorage', () => ({
  secureStorage: {
    getItemSync: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, value),
  },
}));

import usePeaksVisited, { __resetPeaksStoreForTests } from '../usePeaksVisited';

const guest = { token: null, isLoggedIn: false, user: null };
const asUser = (id) => ({ token: `token-${id}`, isLoggedIn: true, user: { id } });

function mockFetch(remoteRegions) {
  global.fetch = vi.fn(async (url, options = {}) => {
    if ((options.method || 'GET') === 'GET') {
      return { ok: true, json: async () => ({ regions: remoteRegions }) };
    }
    return { ok: true, json: async () => ({}) };
  });
  return global.fetch;
}

function putBodies(fetchMock) {
  return fetchMock.mock.calls
    .filter(([, options]) => options?.method === 'PUT')
    .map(([, options]) => JSON.parse(options.body).regions.sort());
}

function pendingIds(userId) {
  const raw = storage.get(`swiss-tracker-u${userId}-visited-peaks-pending`);
  return raw ? Object.keys(JSON.parse(raw)).sort() : [];
}

describe('usePeaksVisited shared store', () => {
  beforeEach(() => {
    storage.clear();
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

  it('authenticated toggles from both surfaces persist in one final PUT set', async () => {
    authState = asUser(1);
    const fetchMock = mockFetch([]);
    const map = renderHook(() => usePeaksVisited());
    const panel = renderHook(() => usePeaksVisited());
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1)); // one shared GET

    act(() => map.result.current.togglePeak('everest'));
    act(() => panel.result.current.togglePeak('k2'));

    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest', 'k2']]), {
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
    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest', 'k2']]), {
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

    // Everest goes to A only; B stays empty and sends no PUT with it.
    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest']]), {
      timeout: 3000,
    });
    expect(result.current.visitedPeaks.size).toBe(0);
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks'))).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);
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

    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest']]), {
      timeout: 3000,
    });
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
    act(() => result.current.togglePeak('everest')); // debounced PUT pending

    authState = guest;
    rerender();
    authState = asUser(1);
    rerender(); // stale GET [] pending, PUT has not landed
    expect(getCount).toBe(2);

    await act(async () => {
      resolveSecondGet({ ok: true, json: async () => ({ regions: [] }) });
    });

    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest']]), {
      timeout: 3000,
    });
  });

  it('guest claim waits for token readiness, then syncs once', async () => {
    const { result, rerender } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest')); // guest

    const fetchMock = mockFetch([]);
    authState = { token: null, isLoggedIn: true, user: { id: 1 } };
    rerender();
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-visited-peaks'))).toEqual([]);
    expect(fetchMock).not.toHaveBeenCalled();

    authState = asUser(1);
    rerender();
    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest']]), {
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
    await waitFor(() => expect(putBodies(fetchMock)).toEqual([['everest']]), {
      timeout: 3000,
    });
  });

  it('toggle during delayed login GET is retained, not PUT blind or erased', async () => {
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

    // No server baseline yet: the debounced full-set PUT is gated and
    // the pending receipt retains the intent instead.
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(putBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['everest']);

    // The GET snapshot resolves empty. It must not rewind visible or
    // local state; reconciliation then PUTs the merged set.
    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: [] }) });
    });
    expect([...result.current.visitedPeaks]).toEqual(['everest']);
    expect(JSON.parse(storage.get('swiss-tracker-u1-visited-peaks'))).toEqual(['everest']);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(putBodies(fetchMock)).toEqual([['everest']]);
    expect(pendingIds(1)).toEqual([]);

    act(() => result.current.togglePeak('k2'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(putBodies(fetchMock)).toEqual([['everest'], ['everest', 'k2']]);
  });

  it('queued PUT does not acknowledge mutations absent from its body', async () => {
    vi.useFakeTimers();
    const resolvePuts = [];
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return Promise.resolve({ ok: true, json: async () => ({ regions: [] }) });
      }
      return new Promise((resolve) => { resolvePuts.push(resolve); });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    const first = renderHook(() => usePeaksVisited());
    await act(async () => {});

    act(() => first.result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(putBodies(fetchMock)).toEqual([['everest']]); // PUT1 in flight

    act(() => first.result.current.togglePeak('k2'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    act(() => first.result.current.togglePeak('annapurna'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    // PUT2 [everest,k2] and PUT3 [everest,k2,annapurna] are queued
    // behind PUT1; neither has executed yet.
    expect(resolvePuts).toHaveLength(1);

    await act(async () => {
      resolvePuts[0]({ ok: true, json: async () => ({}) });
    });
    expect(putBodies(fetchMock)).toEqual([['everest'], ['everest', 'k2']]);

    // PUT2 succeeds. Its body omits Annapurna, so Annapurna's receipt
    // must survive even though it was recorded before PUT2 executed.
    await act(async () => {
      resolvePuts[1]({ ok: true, json: async () => ({}) });
    });
    expect(putBodies(fetchMock)).toEqual([
      ['everest'],
      ['everest', 'k2'],
      ['annapurna', 'everest', 'k2'],
    ]);
    expect(pendingIds(1)).toEqual(['annapurna']);

    // PUT3 fails; reload against server [everest,k2] must restore
    // Annapurna from its surviving receipt, not lose it.
    await act(async () => {
      resolvePuts[2]({ ok: false, status: 500, json: async () => ({}) });
    });
    expect(pendingIds(1)).toEqual(['annapurna']);
    first.unmount();
    __resetPeaksStoreForTests();
    vi.useRealTimers();

    const reloadFetch = mockFetch(['everest', 'k2']);
    const second = renderHook(() => usePeaksVisited());
    await waitFor(() =>
      expect([...second.result.current.visitedPeaks].sort())
        .toEqual(['annapurna', 'everest', 'k2'])
    );
    await waitFor(
      () => expect(putBodies(reloadFetch)).toEqual([['annapurna', 'everest', 'k2']]),
      { timeout: 3000 }
    );
  });

  it('delayed login GET: toggle never PUTs incomplete set over existing server records', async () => {
    vi.useFakeTimers();
    let resolveGet;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        return new Promise((resolve) => { resolveGet = resolve; });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    // Empty cache, server already has K2, login GET still pending.
    authState = asUser(1);
    const { result } = renderHook(() => usePeaksVisited());
    act(() => result.current.togglePeak('everest'));
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    // No blind [everest] PUT that would delete K2 on the server.
    expect(putBodies(fetchMock)).toEqual([]);
    expect(pendingIds(1)).toEqual(['everest']);

    await act(async () => {
      resolveGet({ ok: true, json: async () => ({ regions: ['k2'] }) });
    });
    expect([...result.current.visitedPeaks].sort()).toEqual(['everest', 'k2']);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    expect(putBodies(fetchMock)).toEqual([['everest', 'k2']]);
    expect(pendingIds(1)).toEqual([]);
  });

  it('failed login GET: intent retained without PUT, reload reconciles existing records', async () => {
    vi.useFakeTimers();
    let getCount = 0;
    global.fetch = vi.fn((url, options = {}) => {
      if ((options.method || 'GET') === 'GET') {
        getCount += 1;
        return Promise.resolve({ ok: false, status: 503, json: async () => ({}) });
      }
      return Promise.resolve({ ok: true, json: async () => ({}) });
    });
    const fetchMock = global.fetch;

    authState = asUser(1);
    const first = renderHook(() => usePeaksVisited());
    await act(async () => {}); // initial GET fails, no baseline
    act(() => first.result.current.togglePeak('everest')); // retries GET, also fails
    await act(async () => {});
    expect(getCount).toBe(2);
    await act(async () => { await vi.advanceTimersByTimeAsync(800); });
    // Never PUT [everest] over unseen server records; receipt retained.
    expect(putBodies(fetchMock)).toEqual([]);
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
      () => expect(putBodies(reloadFetch)).toEqual([['everest', 'k2']]),
      { timeout: 3000 }
    );
  });

});
