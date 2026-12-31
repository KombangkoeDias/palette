import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('MRU recording focus gate', () => {
  const store: Record<string, unknown> = {};
  const tabsQuery = vi.fn();
  const tabsGet = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    store['palette:mru'] = ['https://focused.example/'];
    store['palette:visits'] = {};
    store['palette:hidden-frequent'] = [];
    tabsQuery.mockReset();
    tabsGet.mockReset();

    vi.stubGlobal('chrome', {
      storage: {
        local: {
          get: vi.fn((keys: string | string[]) => {
            const list = Array.isArray(keys) ? keys : [keys];
            const out: Record<string, unknown> = {};
            for (const key of list) out[key] = store[key];
            return Promise.resolve(out);
          }),
          set: vi.fn((patch: Record<string, unknown>) => {
            Object.assign(store, patch);
            return Promise.resolve();
          }),
        },
        session: {
          get: vi.fn().mockResolvedValue({}),
          set: vi.fn().mockResolvedValue(undefined),
          remove: vi.fn().mockResolvedValue(undefined),
        },
      },
      tabs: {
        query: tabsQuery,
        get: tabsGet,
      },
      windows: {
        WINDOW_ID_NONE: -1,
      },
      runtime: {
        onConnect: { addListener: vi.fn() },
      },
    });
  });

  function focusTab(tabId: number): void {
    tabsQuery.mockImplementation((query: { active?: boolean; lastFocusedWindow?: boolean; windowId?: number }) => {
      if (query.lastFocusedWindow) {
        return Promise.resolve([{ id: tabId, url: 'https://focused.example/' }]);
      }
      return Promise.resolve([{ id: tabId, url: 'https://focused.example/' }]);
    });
  }

  it('does not record a tab that became active in an unfocused window', async () => {
    focusTab(1);
    const { handleTabActivatedMru } = await import('./mruRecording');
    const { getMru } = await import('./mruService');

    await handleTabActivatedMru(99, 'https://moved.example/');

    expect(await getMru()).toEqual(['https://focused.example/']);
  });

  it('records the focused tab', async () => {
    focusTab(2);
    const { handleTabActivatedMru } = await import('./mruRecording');
    const { getMru } = await import('./mruService');

    await handleTabActivatedMru(2, 'https://now.example/');

    expect(await getMru()).toEqual(['https://now.example/', 'https://focused.example/']);
  });

  it('ignores a reload on an unfocused tab that was moved', async () => {
    focusTab(1);
    const { handleTabActivatedMru, handleTabCompleteMru, handleTabUrlUpdatedMru } = await import(
      './mruRecording'
    );
    const { getMru } = await import('./mruService');

    await handleTabActivatedMru(1, 'https://focused.example/');
    await handleTabUrlUpdatedMru(99, 'https://moved.example/reloaded');
    await handleTabCompleteMru(99, 'https://moved.example/reloaded');

    expect(await getMru()).toEqual(['https://focused.example/']);
  });

  it('records a window-focus switch onto that window’s active tab', async () => {
    tabsQuery.mockImplementation((query: { active?: boolean; lastFocusedWindow?: boolean; windowId?: number }) => {
      if (query.windowId === 7) {
        return Promise.resolve([{ id: 70, url: 'https://other-window.example/' }]);
      }
      return Promise.resolve([{ id: 70, url: 'https://other-window.example/' }]);
    });

    const { handleFocusedWindowMru } = await import('./mruRecording');
    const { getMru } = await import('./mruService');

    await handleFocusedWindowMru(7);

    expect(await getMru()).toEqual(['https://other-window.example/', 'https://focused.example/']);
  });
});
