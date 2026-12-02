import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SNAPSHOT_PORT_NAME } from '../types/messages';

interface MockPort {
  name: string;
  sender?: { tab?: { id?: number } };
  postMessage: ReturnType<typeof vi.fn>;
  disconnect: () => void;
  onDisconnect: {
    addListener: (cb: () => void) => void;
  };
}

function createMockPort(tabId?: number): MockPort {
  const disconnectListeners: (() => void)[] = [];
  return {
    name: SNAPSHOT_PORT_NAME,
    sender: tabId !== undefined ? { tab: { id: tabId } } : {},
    postMessage: vi.fn(),
    disconnect(): void {
      for (const listener of disconnectListeners) listener();
    },
    onDisconnect: {
      addListener(cb: () => void): void {
        disconnectListeners.push(cb);
      },
    },
  };
}

describe('snapshotBroadcast', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useFakeTimers();
  });

  it('performs zero tab/storage queries when no palette port is connected', async () => {
    let connectListener: ((port: chrome.runtime.Port) => void) | undefined;
    const tabsQuery = vi.fn().mockResolvedValue([]);
    const tabGroupsQuery = vi.fn().mockResolvedValue([]);
    const storageGet = vi.fn().mockResolvedValue({});

    vi.stubGlobal('chrome', {
      runtime: {
        onConnect: {
          addListener: (cb: (port: chrome.runtime.Port) => void) => {
            connectListener = cb;
          },
        },
      },
      tabs: { TAB_ID_NONE: -1, query: tabsQuery },
      tabGroups: { query: tabGroupsQuery },
      storage: { local: { get: storageGet } },
    });

    const { registerSnapshotPortListener, scheduleSnapshotBroadcast } =
      await import('./snapshotBroadcast');
    registerSnapshotPortListener();
    expect(connectListener).toBeDefined();

    scheduleSnapshotBroadcast();
    await vi.advanceTimersByTimeAsync(500);

    expect(tabsQuery).not.toHaveBeenCalled();
    expect(tabGroupsQuery).not.toHaveBeenCalled();
    expect(storageGet).not.toHaveBeenCalled();
  });

  it('builds tabs + MRU once for all open palette ports and stops after disconnect', async () => {
    let connectListener: ((port: chrome.runtime.Port) => void) | undefined;
    const tabsQuery = vi.fn().mockResolvedValue([
      { id: 10, windowId: 1, title: 'Docs', url: 'https://docs.example.com', groupId: -1, pinned: false },
      { id: 20, windowId: 2, title: 'App', url: 'https://app.example.com', groupId: -1, pinned: false },
    ]);
    const tabGroupsQuery = vi.fn().mockResolvedValue([]);
    const storageGet = vi.fn().mockResolvedValue({
      'palette:mru': ['https://app.example.com'],
      'palette:visits': {},
      'palette:hidden-frequent': [],
    });

    vi.stubGlobal('chrome', {
      runtime: {
        onConnect: {
          addListener: (cb: (port: chrome.runtime.Port) => void) => {
            connectListener = cb;
          },
        },
      },
      tabs: { TAB_ID_NONE: -1, query: tabsQuery },
      tabGroups: { query: tabGroupsQuery },
      storage: { local: { get: storageGet } },
    });

    const { registerSnapshotPortListener, scheduleSnapshotBroadcast } =
      await import('./snapshotBroadcast');
    registerSnapshotPortListener();

    const portA = createMockPort(10);
    const portB = createMockPort(20);
    connectListener?.(portA as unknown as chrome.runtime.Port);
    connectListener?.(portB as unknown as chrome.runtime.Port);

    scheduleSnapshotBroadcast();
    scheduleSnapshotBroadcast();
    await vi.advanceTimersByTimeAsync(200);

    expect(tabsQuery).toHaveBeenCalledTimes(1);
    expect(storageGet).toHaveBeenCalledTimes(1);
    expect(portA.postMessage).toHaveBeenCalledTimes(1);
    expect(portB.postMessage).toHaveBeenCalledTimes(1);
    expect(portA.postMessage.mock.calls[0]?.[0]).toMatchObject({
      type: 'SNAPSHOT_CHANGED',
      snapshot: { currentTabId: 10 },
    });
    expect(portB.postMessage.mock.calls[0]?.[0]).toMatchObject({
      type: 'SNAPSHOT_CHANGED',
      snapshot: { currentTabId: 20 },
    });

    portA.disconnect();
    portB.disconnect();
    tabsQuery.mockClear();

    scheduleSnapshotBroadcast();
    await vi.advanceTimersByTimeAsync(200);
    expect(tabsQuery).not.toHaveBeenCalled();
  });
});
