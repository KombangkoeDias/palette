import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onExecute } from './index';
import { stopTabSession } from '../services/tabSession';
import type { BackgroundPush } from '../types/messages';
import type { AppProps } from './App';

const opening = vi.hoisted(() => ({ container: {}, input: { value: '' }, dismiss: vi.fn() }));
const { showOpeningPalette, mountPalette } = vi.hoisted(() => ({
  showOpeningPalette: vi.fn(() => opening),
  mountPalette: vi.fn<(props: AppProps, container?: HTMLElement) => void>(),
}));
vi.mock('./openingPalette', () => ({ showOpeningPalette }));
vi.mock('./mountPalette', () => ({ mountPalette }));

function key(key: string, metaKey = true, shiftKey = false): Event {
  const event = Object.assign(new Event('keydown', { cancelable: true }), {
    key,
    metaKey,
    shiftKey,
    ctrlKey: false,
    altKey: false,
  });
  window.dispatchEvent(event);
  return event;
}

describe('cold palette open', () => {
  let push: (message: BackgroundPush) => void;
  const fetchTabs = vi.fn().mockResolvedValue({ tabs: [], mru: [] });
  const disconnect = vi.fn();

  beforeEach(() => {
    opening.input.value = '';
    vi.stubGlobal('window', new EventTarget());
    vi.stubGlobal('navigator', { userAgent: 'Macintosh' });
    const onChanged = { addListener: vi.fn(), removeListener: vi.fn() };
    vi.stubGlobal('chrome', {
      runtime: {
        sendMessage: fetchTabs,
        connect: () => ({ onMessage: onChanged, onDisconnect: onChanged, disconnect }),
        onMessage: {
          addListener(listener: typeof push) {
            push = listener;
          },
          removeListener: vi.fn(),
        },
      },
      storage: {
        onChanged,
        sync: { get: vi.fn().mockResolvedValue({}) },
        session: { onChanged },
      },
    });
    vi.spyOn(Date, 'now').mockReturnValue(1000);
    onExecute();
  });

  afterEach(() => {
    stopTabSession();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('opens synchronously and hands the latest input to a single React mount', async () => {
    expect(showOpeningPalette).not.toHaveBeenCalled();
    expect(fetchTabs).not.toHaveBeenCalled();
    expect(key('j').defaultPrevented).toBe(true);
    expect(fetchTabs).toHaveBeenCalledWith({ type: 'GET_SNAPSHOT' });
    expect(showOpeningPalette).toHaveBeenCalledOnce();
    expect(mountPalette).not.toHaveBeenCalled();
    opening.input.value = 'docs';
    push({ type: 'TOGGLE_PALETTE' });
    expect(showOpeningPalette).toHaveBeenCalledTimes(1);
    expect(fetchTabs).toHaveBeenCalledOnce();

    await vi.dynamicImportSettled();
    expect(mountPalette).toHaveBeenCalledTimes(1);
    expect(mountPalette).toHaveBeenCalledWith(
      {
        initialPalette: { open: true, scope: 'all', initialQuery: 'docs', lastToggleAt: 1000 },
        initialEvents: [],
      },
      opening.container,
    );
    expect(key('j').defaultPrevented).toBe(false);
  });

  it('merges the group id from a duplicate command', async () => {
    key('j', true, true);
    push({ type: 'TOGGLE_PALETTE', scope: 'group', groupId: 7 });
    await vi.dynamicImportSettled();
    expect(mountPalette.mock.calls[0]?.[0].initialPalette).toMatchObject({
      open: true,
      scope: 'group',
      filterGroupId: 7,
    });
  });

  it.each(['escape', 'toggle'])('does not reopen after %s during import', async (action) => {
    push({ type: 'TOGGLE_PALETTE' });
    vi.mocked(Date.now).mockReturnValue(1200);
    if (action === 'escape') key('Escape', false);
    else key('j');
    expect(opening.dismiss).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    await vi.dynamicImportSettled();
    expect(mountPalette.mock.calls[0]?.[0].initialPalette?.open).toBe(false);
  });

  it('keeps queued HUD events without creating a search input', async () => {
    push({ type: 'SHOW_TAB_SWITCHER', tabs: [], activeIndex: 0, walkToken: 1 });
    push({ type: 'DISMISS_HUD' });
    await vi.dynamicImportSettled();
    expect(showOpeningPalette).not.toHaveBeenCalled();
    expect(fetchTabs).not.toHaveBeenCalled();
    expect(mountPalette.mock.calls[0]?.[0].initialEvents?.map((event) => event.kind)).toEqual([
      'show-switcher',
      'dismiss-hud',
    ]);
  });

  it('cleans up and lets the next shortcut retry a failed mount', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    mountPalette.mockImplementationOnce(() => {
      throw new Error('mount failed');
    });
    key('j');
    await vi.dynamicImportSettled();
    expect(opening.dismiss).toHaveBeenCalledOnce();
    expect(disconnect).toHaveBeenCalledOnce();
    key('j');
    await vi.dynamicImportSettled();
    expect(mountPalette).toHaveBeenCalledTimes(2);
    expect(mountPalette.mock.calls[1]?.[0].initialPalette?.open).toBe(true);
  });
});
