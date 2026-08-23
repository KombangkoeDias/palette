import { allWalkModifiersHeld, isModifierEvent, type ChordModifiers } from '../services/settings';

/**
 * Whether a SHOW_TAB_SWITCHER with `walkToken` should be applied.
 *
 * Stale shows after dismiss are ignored. A newer token (or a token ahead of
 * this document's current walk, e.g. after a service-worker restart) is shown.
 */
export function shouldAcceptHudShow(
  walkToken: number,
  dismissedToken: number,
  currentToken: number,
): boolean {
  return walkToken > dismissedToken || walkToken > currentToken;
}

/** Whether this tab's HUD should be dismissed before showing on `targetTabId`. */
export function shouldDismissHudOnOtherTab(
  previousHudTabId: number | undefined,
  targetTabId: number,
): previousHudTabId is number {
  return previousHudTabId !== undefined && previousHudTabId !== targetTabId;
}

/**
 * Whether a keyboard event should end the HUD walk (modifier released).
 * Comma/period keyups are ignored so the HUD does not flicker each step.
 */
export function shouldEndHudWalk(
  hudVisible: boolean,
  required: ChordModifiers | null,
  event: KeyboardEvent,
): boolean {
  if (!hudVisible || required === null) return false;
  if (!isModifierEvent(event)) return false;
  return !allWalkModifiersHeld(required, event);
}

/** Pointer/mouse events can detect Cmd release when keyup is swallowed (Notion). */
export function shouldEndHudWalkOnPointer(
  hudVisible: boolean,
  required: ChordModifiers | null,
  event: { getModifierState(key: string): boolean },
): boolean {
  if (!hudVisible || required === null) return false;
  return !allWalkModifiersHeld(required, event);
}
