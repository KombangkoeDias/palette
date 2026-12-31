import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('moveTabToWindow', () => {
  const tabsGet = vi.fn();
  const tabsMove = vi.fn();
  const tabsUpdate = vi.fn();
  const tabGroupsMove = vi.fn();
  const windowsUpdate = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    tabsGet.mockReset();
    tabsMove.mockReset();
    tabsUpdate.mockReset();
    tabGroupsMove.mockReset();
    windowsUpdate.mockReset();

    tabsMove.mockResolvedValue([]);
    tabsUpdate.mockResolvedValue({});
    tabGroupsMove.mockResolvedValue({});
    windowsUpdate.mockResolvedValue({});

    vi.stubGlobal('chrome', {
      tabs: {
        TAB_ID_NONE: -1,
        get: tabsGet,
        move: tabsMove,
        update: tabsUpdate,
      },
      tabGroups: {
        move: tabGroupsMove,
      },
      windows: {
        update: windowsUpdate,
      },
    });
  });

  it('moves the whole group when the tab belongs to one', async () => {
    tabsGet.mockResolvedValue({ id: 10, windowId: 2, groupId: 7 });

    const { moveTabToWindow } = await import('./tabsService');
    await moveTabToWindow(10, 1);

    expect(tabGroupsMove).toHaveBeenCalledWith(7, { windowId: 1, index: -1 });
    expect(tabsMove).not.toHaveBeenCalled();
    expect(tabsUpdate).toHaveBeenCalledWith(10, { active: true });
    expect(windowsUpdate).toHaveBeenCalledWith(1, { focused: true });
  });

  it('activates a grouped tab already in the target window without moving it', async () => {
    tabsGet.mockResolvedValue({ id: 10, windowId: 1, groupId: 7 });

    const { moveTabToWindow } = await import('./tabsService');
    await moveTabToWindow(10, 1);

    expect(tabGroupsMove).not.toHaveBeenCalled();
    expect(tabsMove).not.toHaveBeenCalled();
    expect(tabsUpdate).toHaveBeenCalledWith(10, { active: true });
  });

  it('moves only the tab when it is ungrouped', async () => {
    tabsGet.mockResolvedValue({ id: 10, windowId: 2, groupId: -1 });

    const { moveTabToWindow } = await import('./tabsService');
    await moveTabToWindow(10, 1);

    expect(tabsMove).toHaveBeenCalledWith(10, { windowId: 1, index: -1 });
    expect(tabGroupsMove).not.toHaveBeenCalled();
    expect(tabsUpdate).toHaveBeenCalledWith(10, { active: true });
  });
});
