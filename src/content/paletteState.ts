import type { PaletteScope } from '../types/settings';

export interface PaletteState {
  open: boolean;
  scope: PaletteScope;
  filterGroupId?: number | undefined;
  lastToggleAt: number;
  /** Text entered before the React bundle finished loading. */
  initialQuery?: string | undefined;
}

export const CLOSED_PALETTE: PaletteState = { open: false, scope: 'all', lastToggleAt: 0 };

// The in-page hotkey and chrome.commands can both report one keypress, even
// on opposite sides of the handoff from the bootstrapper to React.
const TOGGLE_DEBOUNCE_MS = 150;

export function nextPaletteState(
  prev: PaletteState,
  scope: PaletteScope,
  groupId: number | undefined,
  at: number,
): PaletteState {
  const filterGroupId = scope === 'group' ? (groupId ?? prev.filterGroupId) : undefined;
  const duplicate = prev.lastToggleAt > 0 && at - prev.lastToggleAt < TOGGLE_DEBOUNCE_MS;
  if (!duplicate && prev.open && prev.scope === scope && prev.filterGroupId === filterGroupId) {
    return { ...CLOSED_PALETTE, lastToggleAt: at };
  }
  return { open: true, scope, filterGroupId, lastToggleAt: at };
}
