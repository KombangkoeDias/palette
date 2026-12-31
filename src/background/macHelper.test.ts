import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./groupingService', () => ({
  regroupWindowByDomain: vi.fn().mockResolvedValue(undefined),
}));

const sourceBounds = { left: 0, top: 0, width: 800, height: 600 };
const targetBounds = { left: 800, top: 0, width: 800, height: 600 };

describe('moveCurrentGroupToSlot', () => {
  const windowsGetAll = vi.fn();
  const windowsCreate = vi.fn();
  const windowsGet = vi.fn();
  const windowsUpdate = vi.fn();
  const tabsQuery = vi.fn();
  const tabsMove = vi.fn();
  const tabsUpdate = vi.fn();
  const tabsRemove = vi.fn();
  const tabGroupsMove = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    windowsGetAll.mockReset();
    windowsCreate.mockReset();
    windowsGet.mockReset();
    windowsUpdate.mockReset();
    tabsQuery.mockReset();
    tabsMove.mockReset();
    tabsUpdate.mockReset();
    tabsRemove.mockReset();
    tabGroupsMove.mockReset();

    windowsUpdate.mockResolvedValue({});
    tabsMove.mockResolvedValue([]);
    tabsUpdate.mockResolvedValue({});
    tabsRemove.mockResolvedValue(undefined);
    tabGroupsMove.mockResolvedValue({});

    vi.stubGlobal('chrome', {
      windows: {
        getAll: windowsGetAll,
        create: windowsCreate,
        get: windowsGet,
        update: windowsUpdate,
      },
      tabs: {
        query: tabsQuery,
        move: tabsMove,
        update: tabsUpdate,
        remove: tabsRemove,
      },
      tabGroups: {
        move: tabGroupsMove,
      },
      runtime: {
        connectNative: vi.fn(),
        lastError: undefined,
      },
      alarms: {
        create: vi.fn(),
        onAlarm: { addListener: vi.fn() },
      },
    });
  });

  it('moves the current group into the occupant window', async () => {
    windowsGetAll.mockResolvedValue([
      { id: 1, left: 0, top: 0, width: 800, height: 600, incognito: false },
      { id: 2, left: 800, top: 0, width: 800, height: 600, incognito: false },
    ]);
    tabsQuery.mockResolvedValue([{ id: 10, windowId: 1, groupId: 7, active: true }]);

    const { moveCurrentGroupToSlot } = await import('./macHelper');
    await expect(moveCurrentGroupToSlot(sourceBounds, targetBounds)).resolves.toEqual({});

    expect(tabGroupsMove).toHaveBeenCalledWith(7, { windowId: 2, index: -1 });
    expect(tabsMove).not.toHaveBeenCalled();
    expect(windowsUpdate).toHaveBeenCalledWith(2, { focused: true });
  });

  it('places the source window when it only contains the current group', async () => {
    windowsGetAll.mockResolvedValue([
      { id: 1, left: 0, top: 0, width: 800, height: 600, incognito: false },
    ]);
    tabsQuery.mockImplementation((query: { active?: boolean; windowId?: number }) => {
      if (query.active) return Promise.resolve([{ id: 10, windowId: 1, groupId: 7, active: true }]);
      return Promise.resolve([
        { id: 10, windowId: 1, groupId: 7 },
        { id: 11, windowId: 1, groupId: 7 },
      ]);
    });

    const { moveCurrentGroupToSlot } = await import('./macHelper');
    await expect(moveCurrentGroupToSlot(sourceBounds)).resolves.toEqual({ placeSource: true });
    expect(windowsCreate).not.toHaveBeenCalled();
    expect(tabGroupsMove).not.toHaveBeenCalled();
  });

  it('detaches the current group into a new window when other tabs remain', async () => {
    windowsGetAll.mockResolvedValue([
      { id: 1, left: 0, top: 0, width: 800, height: 600, incognito: false },
    ]);
    windowsCreate.mockResolvedValue({
      id: 3,
      left: 40,
      top: 40,
      width: 900,
      height: 700,
      tabs: [{ id: 99 }],
    });
    windowsGet.mockResolvedValue({ id: 3, left: 40, top: 40, width: 900, height: 700 });
    tabsQuery.mockImplementation((query: { active?: boolean; windowId?: number }) => {
      if (query.active) return Promise.resolve([{ id: 10, windowId: 1, groupId: 7, active: true }]);
      if (query.windowId === 3) {
        return Promise.resolve([
          { id: 99, windowId: 3, groupId: -1 },
          { id: 10, windowId: 3, groupId: 7 },
        ]);
      }
      return Promise.resolve([
        { id: 10, windowId: 1, groupId: 7 },
        { id: 12, windowId: 1, groupId: -1 },
      ]);
    });

    const { moveCurrentGroupToSlot } = await import('./macHelper');
    await expect(moveCurrentGroupToSlot(sourceBounds)).resolves.toEqual({
      bounds: { left: 40, top: 40, width: 900, height: 700 },
    });
    expect(tabGroupsMove).toHaveBeenCalledWith(7, { windowId: 3, index: -1 });
    expect(tabsRemove).toHaveBeenCalledWith([99]);
  });

  it('moves only the current tab when it is ungrouped', async () => {
    windowsGetAll.mockResolvedValue([
      { id: 1, left: 0, top: 0, width: 800, height: 600, incognito: false },
      { id: 2, left: 800, top: 0, width: 800, height: 600, incognito: false },
    ]);
    tabsQuery.mockResolvedValue([{ id: 10, windowId: 1, groupId: -1, pinned: false, active: true }]);

    const { moveCurrentGroupToSlot } = await import('./macHelper');
    await moveCurrentGroupToSlot(sourceBounds, targetBounds);

    expect(tabsMove).toHaveBeenCalledWith(10, { windowId: 2, index: -1 });
    expect(tabGroupsMove).not.toHaveBeenCalled();
  });
});
