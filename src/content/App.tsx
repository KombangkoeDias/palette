import { useCallback, useEffect, useRef, useState } from 'react';
import { Palette } from '../components/Palette';
import { TabSwitcher } from '../components/TabSwitcher';
import { isBackgroundPush } from '../types/messages';
import type { PaletteTab } from '../types/tab';
import type { PaletteScope } from '../types/settings';
import { useSettings } from '../hooks/useSettings';
import { PALETTE_OPEN_ATTR } from './constants';
import { CLOSED_PALETTE, nextPaletteState, type PaletteState } from './paletteState';
import { shouldAcceptHudShow, shouldEndHudWalk, shouldEndHudWalkOnPointer } from '../utils/hudWalk';
import { HUD_DISMISS_MESSAGE, HUD_WALK_SESSION_KEY } from '../constants/hudWalk';
import { sendRpc } from '../services/messaging';
import { ensureOverlayHost, setOverlayVisible } from '../utils/dom';
import {
  defaultBackHotkey,
  matchesHotkey,
  modifiersFromEvent,
  modifiersFromHotkey,
  type ChordModifiers,
} from '../services/settings';

export type HudEvent =
  | {
      kind: 'show-switcher';
      tabs: PaletteTab[];
      activeIndex: number;
      walkToken: number;
      modifiers: ChordModifiers | null;
    }
  | { kind: 'dismiss-hud' };

export interface AppProps {
  initialEvents?: readonly HudEvent[];
  initialPalette?: PaletteState;
}

interface SwitcherState {
  tabs: PaletteTab[];
  activeIndex: number;
}

interface InitialHudState {
  switcher: SwitcherState | null;
  walkModifiers: ChordModifiers | null;
  currentWalkToken: number;
  dismissedWalkToken: number;
}

function reduceHudEvents(events: readonly HudEvent[] = []): InitialHudState {
  let switcher: SwitcherState | null = null;
  let walkModifiers: ChordModifiers | null = null;
  let currentWalkToken = 0;
  let dismissedWalkToken = 0;

  const fallbackModifiers = modifiersFromHotkey(defaultBackHotkey());

  for (const event of events) {
    if (event.kind === 'show-switcher') {
      if (shouldAcceptHudShow(event.walkToken, dismissedWalkToken, currentWalkToken)) {
        currentWalkToken = Math.max(currentWalkToken, event.walkToken);
        walkModifiers = event.modifiers ?? walkModifiers ?? fallbackModifiers;
        switcher = { tabs: event.tabs, activeIndex: event.activeIndex };
      }
    } else {
      dismissedWalkToken = currentWalkToken;
      switcher = null;
      walkModifiers = null;
    }
  }

  return { switcher, walkModifiers, currentWalkToken, dismissedWalkToken };
}

/**
 * Root content-script component.
 *
 * Owns only the open/closed state of the overlay. Mounted lazily on the first
 * palette or HUD trigger in a tab so idle pages never load React or Fuse.js.
 */
export function App({
  initialEvents,
  initialPalette = CLOSED_PALETTE,
}: AppProps): React.ReactElement | null {
  const [initial] = useState(() => reduceHudEvents(initialEvents));
  const [palette, setPalette] = useState(initialPalette);
  const [switcher, setSwitcher] = useState<SwitcherState | null>(initial.switcher);
  /** Modifiers held when the current HUD walk chord started (from settings). */
  const walkModifiersRef = useRef<ChordModifiers | null>(initial.walkModifiers);
  const switcherVisibleRef = useRef(initial.switcher !== null);
  const currentWalkTokenRef = useRef(initial.currentWalkToken);
  const dismissedWalkTokenRef = useRef(initial.dismissedWalkToken);
  const settings = useSettings();
  const hotkeyRef = useRef(settings.toggleHotkey);
  const groupHotkeyRef = useRef(settings.toggleGroupHotkey);
  const backHotkeyRef = useRef(settings.backHotkey);
  const forwardHotkeyRef = useRef(settings.forwardHotkey);
  const groupBackHotkeyRef = useRef(settings.groupBackHotkey);
  const groupForwardHotkeyRef = useRef(settings.groupForwardHotkey);

  useEffect(() => {
    hotkeyRef.current = settings.toggleHotkey;
    groupHotkeyRef.current = settings.toggleGroupHotkey;
    backHotkeyRef.current = settings.backHotkey;
    forwardHotkeyRef.current = settings.forwardHotkey;
    groupBackHotkeyRef.current = settings.groupBackHotkey;
    groupForwardHotkeyRef.current = settings.groupForwardHotkey;
  }, [
    settings.toggleHotkey,
    settings.toggleGroupHotkey,
    settings.backHotkey,
    settings.forwardHotkey,
    settings.groupBackHotkey,
    settings.groupForwardHotkey,
  ]);

  useEffect(() => {
    switcherVisibleRef.current = switcher !== null;
  }, [switcher]);

  const dismissSwitcher = useCallback(() => {
    dismissedWalkTokenRef.current = currentWalkTokenRef.current;
    switcherVisibleRef.current = false;
    setSwitcher(null);
    walkModifiersRef.current = null;
  }, []);

  const finishHudWalk = useCallback(() => {
    if (!switcherVisibleRef.current) return;
    dismissSwitcher();
    void sendRpc({ type: 'COMMIT_HUD_WALK' });
  }, [dismissSwitcher]);

  const dismissHudFromExternalSignal = useCallback(() => {
    if (!switcherVisibleRef.current) return;
    dismissSwitcher();
  }, [dismissSwitcher]);

  const endHudWalkIfModifiersReleased = useCallback(
    (event: KeyboardEvent) => {
      if (!shouldEndHudWalk(switcherVisibleRef.current, walkModifiersRef.current, event)) return;
      finishHudWalk();
    },
    [finishHudWalk],
  );

  const matchesNavHotkey = useCallback((event: KeyboardEvent): boolean => {
    return (
      matchesHotkey(event, backHotkeyRef.current) ||
      matchesHotkey(event, forwardHotkeyRef.current) ||
      matchesHotkey(event, groupBackHotkeyRef.current) ||
      matchesHotkey(event, groupForwardHotkeyRef.current)
    );
  }, []);

  const navigateHistory = useCallback(
    (direction: 'back' | 'forward', scope: 'all' | 'group', event: KeyboardEvent) => {
      walkModifiersRef.current = modifiersFromEvent(event);
      void chrome.runtime.sendMessage({
        type: 'NAVIGATE_TAB_HISTORY',
        direction,
        scope,
        modifiers: walkModifiersRef.current,
      });
    },
    [],
  );

  const openPalette = useCallback((scope: PaletteScope, groupId?: number) => {
    ensureOverlayHost();
    const now = Date.now();
    setPalette((prev) => nextPaletteState(prev, scope, groupId, now));
  }, []);

  const toggleAll = useCallback(() => {
    openPalette('all');
  }, [openPalette]);

  const applyGroupFilter = useCallback((groupId: number) => {
    setPalette((prev) => {
      if (!prev.open || prev.scope !== 'group') return prev;
      if (prev.filterGroupId === groupId) return prev;
      return { ...prev, filterGroupId: groupId };
    });
  }, []);

  const resolveCurrentTabGroupFilter = useCallback(() => {
    const tabsApi = (chrome as { tabs?: typeof chrome.tabs }).tabs;
    if (typeof tabsApi?.getCurrent !== 'function') return;
    void tabsApi.getCurrent().then((tab) => {
      const groupId = tab?.groupId !== undefined && tab.groupId !== -1 ? tab.groupId : undefined;
      if (groupId !== undefined) applyGroupFilter(groupId);
    });
  }, [applyGroupFilter]);

  const toggleGroup = useCallback(() => {
    openPalette('group');
    resolveCurrentTabGroupFilter();
  }, [openPalette, resolveCurrentTabGroupFilter]);

  const showSwitcher = useCallback((next: SwitcherState, walkToken: number) => {
    if (!shouldAcceptHudShow(walkToken, dismissedWalkTokenRef.current, currentWalkTokenRef.current)) {
      return;
    }
    ensureOverlayHost();
    currentWalkTokenRef.current = Math.max(currentWalkTokenRef.current, walkToken);
    walkModifiersRef.current ??= modifiersFromHotkey(backHotkeyRef.current);
    switcherVisibleRef.current = true;
    setSwitcher(next);
  }, []);

  useEffect(() => {
    if (initialPalette.scope === 'group' && initialPalette.filterGroupId === undefined) {
      resolveCurrentTabGroupFilter();
    }
  }, [initialPalette, resolveCurrentTabGroupFilter]);

  useEffect(() => {
    const listener = (message: unknown): void => {
      if (!isBackgroundPush(message)) return;
      if (message.type === 'TOGGLE_PALETTE') {
        if (message.scope === 'group') openPalette('group', message.groupId);
        else openPalette('all');
      } else if (message.type === 'SHOW_TAB_SWITCHER') {
        showSwitcher(
          { tabs: message.tabs, activeIndex: message.activeIndex },
          message.walkToken,
        );
      } else if (message.type === 'DISMISS_HUD') {
        dismissSwitcher();
      }
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [openPalette, showSwitcher, dismissSwitcher]);

  // Notion/Brex commit MRU from iframe hudKeyboard; the top frame may never see
  // Meta keyup or DISMISS_HUD. Closing when the background clears walk session
  // keeps the overlay in sync regardless of which frame ended the walk.
  useEffect(() => {
    const onSessionChange = (changes: Record<string, chrome.storage.StorageChange>): void => {
      if (changes[HUD_WALK_SESSION_KEY] === undefined) return;
      if (changes[HUD_WALK_SESSION_KEY].newValue === undefined && switcherVisibleRef.current) {
        dismissSwitcher();
      }
    };
    chrome.storage.session.onChanged.addListener(onSessionChange);
    return () => {
      chrome.storage.session.onChanged.removeListener(onSessionChange);
    };
  }, [dismissSwitcher]);

  // Iframes (Notion editors, etc.) post this when they detect modifier release.
  useEffect(() => {
    const onMessage = (event: MessageEvent): void => {
      const data = event.data as { type?: unknown } | null | undefined;
      if (data?.type !== HUD_DISMISS_MESSAGE) return;
      dismissHudFromExternalSignal();
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
    };
  }, [dismissHudFromExternalSignal]);

  useEffect(() => {
    if (palette.open) document.documentElement.setAttribute(PALETTE_OPEN_ATTR, '');
    else document.documentElement.removeAttribute(PALETTE_OPEN_ATTR);
    return () => {
      document.documentElement.removeAttribute(PALETTE_OPEN_ATTR);
    };
  }, [palette.open]);

  useEffect(() => {
    setOverlayVisible(palette.open || switcher !== null);
  }, [palette.open, switcher]);

  useEffect(() => {
    return () => {
      setOverlayVisible(false);
    };
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent): void => {
      if (matchesNavHotkey(event)) {
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        if (matchesHotkey(event, backHotkeyRef.current)) {
          navigateHistory('back', 'all', event);
        } else if (matchesHotkey(event, forwardHotkeyRef.current)) {
          navigateHistory('forward', 'all', event);
        } else if (matchesHotkey(event, groupBackHotkeyRef.current)) {
          navigateHistory('back', 'group', event);
        } else {
          navigateHistory('forward', 'group', event);
        }
        return;
      }
      endHudWalkIfModifiersReleased(event);
      if (matchesHotkey(event, groupHotkeyRef.current)) {
        event.preventDefault();
        event.stopPropagation();
        toggleGroup();
        return;
      }
      if (!matchesHotkey(event, hotkeyRef.current)) return;
      event.preventDefault();
      event.stopPropagation();
      toggleAll();
    };

    const onKeyUp = (event: KeyboardEvent): void => {
      endHudWalkIfModifiersReleased(event);
    };

    // Window capture runs before document-level page shortcuts (YouTube, etc.).
    window.addEventListener('keydown', onKeyDown, { capture: true });
    window.addEventListener('keyup', onKeyUp, { capture: true });
    return () => {
      window.removeEventListener('keydown', onKeyDown, { capture: true });
      window.removeEventListener('keyup', onKeyUp, { capture: true });
    };
  }, [toggleAll, toggleGroup, navigateHistory, matchesNavHotkey, endHudWalkIfModifiersReleased]);

  // Only attach pointer listeners while the HUD switcher is visible so idle
  // pages pay zero per-mousemove listener cost.
  const isSwitcherOpen = switcher !== null;
  useEffect(() => {
    if (!isSwitcherOpen) return;

    const onPointer = (event: Event): void => {
      if (
        !(event instanceof MouseEvent) &&
        !(event instanceof PointerEvent) &&
        !(event instanceof WheelEvent)
      ) {
        return;
      }
      const walkModifiers = walkModifiersRef.current;
      if (!shouldEndHudWalkOnPointer(switcherVisibleRef.current, walkModifiers, event)) return;
      finishHudWalk();
    };

    window.addEventListener('pointermove', onPointer, { capture: true, passive: true });
    window.addEventListener('pointerdown', onPointer, { capture: true, passive: true });
    return () => {
      window.removeEventListener('pointermove', onPointer, { capture: true });
      window.removeEventListener('pointerdown', onPointer, { capture: true });
    };
  }, [isSwitcherOpen, finishHudWalk]);

  const close = useCallback(() => {
    setPalette(CLOSED_PALETTE);
  }, []);

  if (!palette.open && switcher === null) return null;
  return (
    <>
      {switcher !== null ? (
        <TabSwitcher tabs={switcher.tabs} activeIndex={switcher.activeIndex} />
      ) : null}
      {palette.open ? (
        <Palette
          scope={palette.scope}
          keymap={settings.keymap}
          filterGroupId={palette.filterGroupId}
          initialQuery={palette.initialQuery}
          onClose={close}
        />
      ) : null}
    </>
  );
}
