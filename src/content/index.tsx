import type { HudEvent } from './App';
import { showOpeningPalette, type OpeningPalette } from './openingPalette';
import { CLOSED_PALETTE, nextPaletteState, type PaletteState } from './paletteState';
import { HUD_DISMISS_MESSAGE, HUD_WALK_SESSION_KEY } from '../constants/hudWalk';
import {
  defaultSettings,
  getSettings,
  matchesHotkey,
  modifiersFromEvent,
  onSettingsChanged,
  type ChordModifiers,
} from '../services/settings';
import { isBackgroundPush } from '../types/messages';
import { startTabSession, stopTabSession } from '../services/tabSession';

/**
 * Lightweight content-script bootstrapper.
 *
 * Avoids importing React, ReactDOM, Fuse.js, or creating a Shadow DOM host on
 * idle tabs. Hotkeys and background triggers are watched with minimal vanilla
 * listeners; the full UI bundle is dynamically imported only on the first
 * palette open or HUD display in this tab.
 */
function setupLazyPalette(): void {
  let settings = defaultSettings();
  let walkModifiers: ChordModifiers | null = null;
  let mountPromise: Promise<void> | null = null;
  const pendingEvents: HudEvent[] = [];
  let palette: PaletteState = CLOSED_PALETTE;
  let opening: OpeningPalette | undefined;

  void getSettings()
    .then((loaded) => {
      settings = loaded;
    })
    .catch(() => undefined);

  const unsubscribeSettings = onSettingsChanged((next) => {
    settings = next;
  });

  const onSessionChange = (changes: Record<string, chrome.storage.StorageChange>): void => {
    if (mountPromise === null) return;
    if (changes[HUD_WALK_SESSION_KEY]?.newValue === undefined) {
      pendingEvents.push({ kind: 'dismiss-hud' });
    }
  };

  const onWindowMessage = (event: MessageEvent): void => {
    if (mountPromise === null) return;
    const data = event.data as { type?: unknown } | null | undefined;
    if (data?.type === HUD_DISMISS_MESSAGE) {
      pendingEvents.push({ kind: 'dismiss-hud' });
    }
  };

  const detachBootstrapListeners = (): void => {
    unsubscribeSettings();
    window.removeEventListener('keydown', onKeyDown, { capture: true });
    chrome.runtime.onMessage.removeListener(onRuntimeMessage);
    chrome.storage.session.onChanged.removeListener(onSessionChange);
    window.removeEventListener('message', onWindowMessage);
  };

  const closeOpening = (): void => {
    stopTabSession();
    opening?.dismiss();
    opening = undefined;
    palette = CLOSED_PALETTE;
  };

  const ensureMounted = (): void => {
    if (mountPromise !== null) return;
    chrome.storage.session.onChanged.addListener(onSessionChange);
    window.addEventListener('message', onWindowMessage);

    mountPromise = import('./mountPalette')
      .then(({ mountPalette }) => {
        // Read at handoff, not at keydown: the native input may have changed
        // while Chrome was loading the UI. flushSync installs React's listeners
        // and focuses its input before the next keystroke can arrive.
        const initialPalette = { ...palette, initialQuery: opening?.input.value };
        mountPalette({ initialPalette, initialEvents: pendingEvents }, opening?.container);
        detachBootstrapListeners();
      })
      .catch((error: unknown) => {
        closeOpening();
        mountPromise = null;
        pendingEvents.length = 0;
        chrome.storage.session.onChanged.removeListener(onSessionChange);
        window.removeEventListener('message', onWindowMessage);
        console.error('[Palette] failed to mount UI', error);
      });
  };

  const toggle = (scope: PaletteState['scope'], groupId?: number): void => {
    ensureMounted();
    palette = nextPaletteState(palette, scope, groupId, Date.now());
    if (!palette.open) {
      closeOpening();
      return;
    }
    startTabSession();
    opening ??= showOpeningPalette(closeOpening);
  };

  const matchesNavHotkey = (event: KeyboardEvent): boolean => {
    return (
      matchesHotkey(event, settings.backHotkey) ||
      matchesHotkey(event, settings.forwardHotkey) ||
      matchesHotkey(event, settings.groupBackHotkey) ||
      matchesHotkey(event, settings.groupForwardHotkey)
    );
  };

  const onKeyDown = (event: KeyboardEvent): void => {
    if (opening && matchesHotkey(event, settings.keymap.close)) {
      event.preventDefault();
      event.stopPropagation();
      closeOpening();
      return;
    }

    if (matchesNavHotkey(event)) {
      if (event.repeat) return;
      event.preventDefault();
      event.stopPropagation();
      walkModifiers = modifiersFromEvent(event);

      let direction: 'back' | 'forward' = 'forward';
      let scope: 'all' | 'group' = 'group';
      if (matchesHotkey(event, settings.backHotkey)) {
        direction = 'back';
        scope = 'all';
      } else if (matchesHotkey(event, settings.forwardHotkey)) {
        direction = 'forward';
        scope = 'all';
      } else if (matchesHotkey(event, settings.groupBackHotkey)) {
        direction = 'back';
        scope = 'group';
      }

      void chrome.runtime.sendMessage({
        type: 'NAVIGATE_TAB_HISTORY',
        direction,
        scope,
        modifiers: walkModifiers,
      });
      return;
    }

    if (matchesHotkey(event, settings.toggleGroupHotkey)) {
      event.preventDefault();
      event.stopPropagation();
      toggle('group');
      return;
    }

    if (!matchesHotkey(event, settings.toggleHotkey)) return;
    event.preventDefault();
    event.stopPropagation();
    toggle('all');
  };

  const onRuntimeMessage = (message: unknown): void => {
    if (!isBackgroundPush(message)) return;
    if (message.type === 'TOGGLE_PALETTE') {
      toggle(message.scope === 'group' ? 'group' : 'all', message.groupId);
    } else if (message.type === 'SHOW_TAB_SWITCHER') {
      pendingEvents.push({
        kind: 'show-switcher',
        tabs: message.tabs,
        activeIndex: message.activeIndex,
        walkToken: message.walkToken,
        modifiers: walkModifiers,
      });
      ensureMounted();
    } else if (message.type === 'DISMISS_HUD' && mountPromise !== null) {
      pendingEvents.push({ kind: 'dismiss-hud' });
    }
  };

  window.addEventListener('keydown', onKeyDown, { capture: true });
  chrome.runtime.onMessage.addListener(onRuntimeMessage);
}

/** CRXJS calls this when the content script loads on a page. */
export function onExecute(): void {
  setupLazyPalette();
}
