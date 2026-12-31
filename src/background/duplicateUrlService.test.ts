import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('registerDuplicateUrlGuard', () => {
  const tabsGet = vi.fn();
  const tabsQuery = vi.fn();
  const tabsUpdate = vi.fn();
  const tabsRemove = vi.fn();
  const windowsUpdate = vi.fn();
  const onCreated = { addListener: vi.fn() };
  const onUpdated = { addListener: vi.fn() };
  const onRemoved = { addListener: vi.fn() };

  beforeEach(() => {
    vi.resetModules();
    tabsGet.mockReset();
    tabsQuery.mockReset();
    tabsUpdate.mockReset();
    tabsRemove.mockReset();
    windowsUpdate.mockReset();
    onCreated.addListener.mockReset();
    onUpdated.addListener.mockReset();
    onRemoved.addListener.mockReset();

    tabsUpdate.mockResolvedValue({});
    tabsRemove.mockResolvedValue(undefined);
    windowsUpdate.mockResolvedValue({});

    vi.stubGlobal('chrome', {
      tabs: {
        TAB_ID_NONE: -1,
        get: tabsGet,
        query: tabsQuery,
        update: tabsUpdate,
        remove: tabsRemove,
        onCreated,
        onUpdated,
        onRemoved,
      },
      windows: {
        update: windowsUpdate,
      },
    });
  });

  async function createTab(tab: Partial<chrome.tabs.Tab> & { id: number }): Promise<void> {
    const { registerDuplicateUrlGuard } = await import('./duplicateUrlService');
    registerDuplicateUrlGuard();
    const listener = onCreated.addListener.mock.calls[0]?.[0] as (
      tab: Partial<chrome.tabs.Tab> & { id: number },
    ) => void;
    listener(tab);
    await vi.waitFor(() => {
      expect(tabsGet).toHaveBeenCalled();
    });
  }

  it('focuses the existing tab and closes the new one when the URL matches without query', async () => {
    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 2,
      incognito: false,
      pendingUrl: 'https://example.com/page?utm=2',
    });
    tabsQuery.mockResolvedValue([
      {
        id: 10,
        windowId: 1,
        incognito: false,
        url: 'https://example.com/page?utm=1',
        lastAccessed: 5,
      },
      {
        id: 20,
        windowId: 2,
        incognito: false,
        pendingUrl: 'https://example.com/page?utm=2',
        lastAccessed: 9,
      },
    ]);

    await createTab({ id: 20, windowId: 2, incognito: false });
    await vi.waitFor(() => {
      expect(tabsRemove).toHaveBeenCalledWith(20);
    });

    expect(tabsUpdate).toHaveBeenCalledWith(10, { active: true });
    expect(windowsUpdate).toHaveBeenCalledWith(1, { focused: true });
  });

  it('leaves a new tab alone when the path is different', async () => {
    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 1,
      incognito: false,
      url: 'https://example.com/other',
    });
    tabsQuery.mockResolvedValue([
      { id: 10, windowId: 1, incognito: false, url: 'https://example.com/page', lastAccessed: 5 },
      { id: 20, windowId: 1, incognito: false, url: 'https://example.com/other', lastAccessed: 9 },
    ]);

    await createTab({ id: 20, windowId: 1, incognito: false });
    await vi.waitFor(() => {
      expect(tabsQuery).toHaveBeenCalled();
    });

    expect(tabsRemove).not.toHaveBeenCalled();
    expect(tabsUpdate).not.toHaveBeenCalled();
  });

  it('does not treat a new-tab page as a duplicate URL', async () => {
    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 1,
      incognito: false,
      url: 'chrome://newtab/',
    });

    await createTab({ id: 20, windowId: 1, incognito: false });
    await Promise.resolve();

    expect(tabsQuery).not.toHaveBeenCalled();
    expect(tabsRemove).not.toHaveBeenCalled();
  });
});
