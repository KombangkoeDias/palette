import { useCallback, useEffect, useRef, useState } from 'react';
import { Palette } from '../components/Palette';
import { TabSwitcher } from '../components/TabSwitcher';
import { isBackgroundPush } from '../types/messages';
import type { PaletteTab } from '../types/tab';
import type { PaletteScope } from '../types/settings';
import { useSettings } from '../hooks/useSettings';
import { PALETTE_OPEN_ATTR } from './constants';
import { shouldAcceptHudShow, shouldEndHudWalk, shouldEndHudWalkOnPointer } from '../utils/hudWalk';
import { HUD_DISMISS_MESSAGE, HUD_WALK_SESSION_KEY } from '../constants/hudWalk';
import { sendRpc } from '../services/messaging';
import { ensureOverlayHost, setOverlayVisible } from '../utils/dom';
import {
  defaultBackHotkey,
  defaultWhitelistHotkey,
  matchesHotkey,
  modifiersFromEvent,
  modifiersFromHotkey,
  type ChordModifiers,
} from '../services/settings';

// If both the background command and the in-page interceptor react to the same
// keypress, ignore the second toggle that lands within this window.
const TOGGLE_DEBOUNCE_MS = 150;

export type BootstrapEvent =
  | {
      kind: 'toggle';
      scope: PaletteScope;
      groupId?: number | undefined;
      resolveCurrentTabGroup?: boolean | undefined;
      at: number;
    }
  | {
      kind: 'show-switcher';
      tabs: PaletteTab[];
      activeIndex: number;
      walkToken: number;
      modifiers: ChordModifiers | null;
    }
  | { kind: 'dismiss-hud' };

interface AppProps {
  initialEvents?: readonly BootstrapEvent[] | undefined;
}

interface SwitcherState {
  tabs: PaletteTab[];
  activeIndex: number;
}

interface PaletteState {
  open: boolean;
  scope: PaletteScope;
  filterGroupId?: number | undefined;
}

interface InitialOverlayState {
  palette: PaletteState;
  switcher: SwitcherState | null;
  lastToggleAt: number;
  walkModifiers: ChordModifiers | null;
  currentWalkToken: number;
  dismissedWalkToken: number;
  needsGroupResolve: boolean;
}

const CLOSED_PALETTE: PaletteState = { open: false, scope: 'all' };

function nextPaletteState(
  prev: PaletteState,
  scope: PaletteScope,
  groupId: number | undefined,
  withinDebounce: boolean,
): PaletteState {
  const resolvedGroupId = scope === 'group' ? (groupId ?? prev.filterGroupId) : undefined;

  // A second handler often fires within a few ms (content script + manifest
  // command). Merge into the open palette instead of closing or no-op'ing.
  if (withinDebounce) {
    if (!prev.open) {
      return { open: true, scope, filterGroupId: resolvedGroupId };
    }
    if (prev.scope !== scope) {
      return { open: true, scope, filterGroupId: resolvedGroupId };
    }
    if (
      scope === 'group' &&
      resolvedGroupId !== undefined &&
      prev.filterGroupId !== resolvedGroupId
    ) {
      return { ...prev, filterGroupId: resolvedGroupId };
    }
    return prev;
  }

  const sameMode =
    prev.open &&
    prev.scope === scope &&
    (scope === 'all' || prev.filterGroupId === resolvedGroupId);
  if (sameMode) return CLOSED_PALETTE;
  return { open: true, scope, filterGroupId: resolvedGroupId };
}

function reduceBootstrapEvents(
  events: readonly BootstrapEvent[] | undefined,
): InitialOverlayState {
  let palette: PaletteState = CLOSED_PALETTE;
  let switcher: SwitcherState | null = null;
  let lastToggleAt = 0;
  let walkModifiers: ChordModifiers | null = null;
  let currentWalkToken = 0;
  let dismissedWalkToken = 0;
  let needsGroupResolve = false;

  if (!events || events.length === 0) {
    return {
      palette,
      switcher,
      lastToggleAt,
      walkModifiers,
      currentWalkToken,
      dismissedWalkToken,
      needsGroupResolve,
    };
  }

  const fallbackModifiers = modifiersFromHotkey(defaultBackHotkey());

  for (const event of events) {
    if (event.kind === 'toggle') {
      const withinDebounce = lastToggleAt > 0 && event.at - lastToggleAt < TOGGLE_DEBOUNCE_MS;
      lastToggleAt = event.at;
      palette = nextPaletteState(palette, event.scope, event.groupId, withinDebounce);
      if (event.resolveCurrentTabGroup === true) needsGroupResolve = true;
    } else if (event.kind === 'show-switcher') {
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

  return {
    palette,
    switcher,
    lastToggleAt,
    walkModifiers,
    currentWalkToken,
    dismissedWalkToken,
    needsGroupResolve,
  };
}

/**
 * Root content-script component.
 *
 * Owns only the open/closed state of the overlay. Mounted lazily on the first
 * palette or HUD trigger in a tab so idle pages never load React or Fuse.js.
 */
export function App({ initialEvents }: AppProps): React.ReactElement | null {
  const [initial] = useState(() => reduceBootstrapEvents(initialEvents));
  const [palette, setPalette] = useState<PaletteState>(initial.palette);
  const [switcher, setSwitcher] = useState<SwitcherState | null>(initial.switcher);
  const lastToggleAt = useRef(initial.lastToggleAt);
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
  const whitelistHotkeyRef = useRef(defaultWhitelistHotkey());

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
    const withinDebounce = lastToggleAt.current > 0 && now - lastToggleAt.current < TOGGLE_DEBOUNCE_MS;
    lastToggleAt.current = now;
    setPalette((prev) => nextPaletteState(prev, scope, groupId, withinDebounce));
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
    if (initial.needsGroupResolve) {
      resolveCurrentTabGroupFilter();
    }
  }, [initial.needsGroupResolve, resolveCurrentTabGroupFilter]);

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
      if (matchesHotkey(event, whitelistHotkeyRef.current)) {
        if (event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
        void sendRpc({ type: 'WHITELIST_CURRENT_TAB_URL' });
        return;
      }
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
  }, [
    toggleAll,
    toggleGroup,
    navigateHistory,
    matchesNavHotkey,
    endHudWalkIfModifiersReleased,
  ]);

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
        <Palette scope={palette.scope} filterGroupId={palette.filterGroupId} onClose={close} />
      ) : null}
    </>
  );
}
