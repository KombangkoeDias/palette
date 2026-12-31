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
  const storageGet = vi.fn();
  const storageSet = vi.fn();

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
    storageGet.mockReset();
    storageSet.mockReset();

    tabsUpdate.mockResolvedValue({});
    tabsRemove.mockResolvedValue(undefined);
    windowsUpdate.mockResolvedValue({});
    storageGet.mockResolvedValue({});
    storageSet.mockResolvedValue(undefined);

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
      storage: {
        sync: {
          get: storageGet,
          set: storageSet,
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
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

  it('keeps the new tab and closes the old one when the URL matches without query', async () => {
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
      expect(tabsRemove).toHaveBeenCalledWith(10);
    });

    expect(tabsRemove).not.toHaveBeenCalledWith(20);
    expect(tabsUpdate).toHaveBeenCalledWith(20, { active: true });
    expect(windowsUpdate).toHaveBeenCalledWith(2, { focused: true });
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

    expect(tabsRemove).not.toHaveBeenCalled();
  });

  it('leaves a new tab alone when the URL is on the whitelist', async () => {
    storageGet.mockResolvedValue({
      'palette:settings': {
        duplicateUrlWhitelist: ['https://example.com/page'],
      },
    });
    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 1,
      incognito: false,
      url: 'https://example.com/page?utm=2',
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
        windowId: 1,
        incognito: false,
        url: 'https://example.com/page?utm=2',
        lastAccessed: 9,
      },
    ]);

    await createTab({ id: 20, windowId: 1, incognito: false });
    await vi.waitFor(() => {
      expect(storageGet).toHaveBeenCalled();
    });

    expect(tabsRemove).not.toHaveBeenCalled();
    expect(tabsUpdate).not.toHaveBeenCalled();
  });

  it('reuses an open Google search when another tab searches from the homepage', async () => {
    tabsQuery.mockResolvedValue([
      {
        id: 10,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/search?q=test',
        lastAccessed: 5,
      },
      {
        id: 20,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/',
        lastAccessed: 9,
      },
    ]);
    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 1,
      incognito: false,
      url: 'https://www.google.com/',
    });

    const { registerDuplicateUrlGuard } = await import('./duplicateUrlService');
    registerDuplicateUrlGuard();
    await vi.waitFor(() => {
      expect(tabsQuery).toHaveBeenCalled();
    });

    tabsGet.mockResolvedValue({
      id: 20,
      windowId: 1,
      incognito: false,
      url: 'https://www.google.com/search?q=test%27',
    });
    tabsQuery.mockResolvedValue([
      {
        id: 10,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/search?q=test',
        lastAccessed: 5,
      },
      {
        id: 20,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/search?q=test%27',
        lastAccessed: 9,
      },
    ]);

    const onUpdatedListener = onUpdated.addListener.mock.calls[0]?.[0] as (
      tabId: number,
      changeInfo: { url?: string },
    ) => void;
    onUpdatedListener(20, { url: 'https://www.google.com/search?q=test%27' });

    await vi.waitFor(() => {
      expect(tabsRemove).toHaveBeenCalledWith(10);
    });
    expect(tabsRemove).not.toHaveBeenCalledWith(20);
    expect(tabsUpdate).toHaveBeenCalledWith(20, { active: true });
  });

  it('keeps a later navigation even when that tab has a lower id', async () => {
    tabsQuery.mockResolvedValue([
      {
        id: 5,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/',
        lastAccessed: 9,
      },
      {
        id: 20,
        windowId: 2,
        incognito: false,
        url: 'https://www.google.com/search?q=test',
        lastAccessed: 5,
      },
    ]);
    tabsGet.mockResolvedValue({
      id: 5,
      windowId: 1,
      incognito: false,
      url: 'https://www.google.com/',
    });

    const { registerDuplicateUrlGuard } = await import('./duplicateUrlService');
    registerDuplicateUrlGuard();
    await vi.waitFor(() => {
      expect(tabsQuery).toHaveBeenCalled();
    });

    tabsGet.mockResolvedValue({
      id: 5,
      windowId: 1,
      incognito: false,
      url: 'https://www.google.com/search?q=test%27',
    });
    tabsQuery.mockResolvedValue([
      {
        id: 5,
        windowId: 1,
        incognito: false,
        url: 'https://www.google.com/search?q=test%27',
        lastAccessed: 9,
      },
      {
        id: 20,
        windowId: 2,
        incognito: false,
        url: 'https://www.google.com/search?q=test',
        lastAccessed: 5,
      },
    ]);

    const onUpdatedListener = onUpdated.addListener.mock.calls[0]?.[0] as (
      tabId: number,
      changeInfo: { url?: string },
    ) => void;
    onUpdatedListener(5, { url: 'https://www.google.com/search?q=test%27' });

    await vi.waitFor(() => {
      expect(tabsRemove).toHaveBeenCalledWith(20);
    });
    expect(tabsRemove).not.toHaveBeenCalledWith(5);
    expect(tabsUpdate).toHaveBeenCalledWith(5, { active: true });
  });
});

describe('whitelistFocusedTabUrl', () => {
  const tabsQuery = vi.fn();
  const storageGet = vi.fn();
  const storageSet = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    tabsQuery.mockReset();
    storageGet.mockReset();
    storageSet.mockReset();
    storageGet.mockResolvedValue({});
    storageSet.mockResolvedValue(undefined);

    vi.stubGlobal('chrome', {
      tabs: {
        query: tabsQuery,
      },
      storage: {
        sync: {
          get: storageGet,
          set: storageSet,
        },
        onChanged: {
          addListener: vi.fn(),
          removeListener: vi.fn(),
        },
      },
    });
  });

  it('saves the focused tab URL identity into settings', async () => {
    tabsQuery.mockResolvedValue([
      { id: 10, url: 'https://example.com/page?utm=1', pendingUrl: undefined },
    ]);

    const { whitelistFocusedTabUrl } = await import('./duplicateUrlService');
    await expect(whitelistFocusedTabUrl()).resolves.toEqual({
      ok: true,
      identity: 'https://example.com/page',
    });

    expect(storageSet).toHaveBeenCalledTimes(1);
    const stored = storageSet.mock.calls[0]?.[0] as {
      'palette:settings'?: { duplicateUrlWhitelist?: string[] };
    };
    expect(stored['palette:settings']?.duplicateUrlWhitelist).toEqual(['https://example.com/page']);
  });
});
