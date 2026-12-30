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

describe('usePeaksVisited shared store', () => {
  beforeEach(() => {
    storage.clear();
    __resetPeaksStoreForTests();
    authState = guest;
    mockFetch([]);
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
});
