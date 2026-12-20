// One title line plus one subtitle line. The panel is capped at 560px.
export const ROW_HEIGHT = 56;
const MAX_VISIBLE_ROWS = 10;
const OVERSCAN = 4;
const LIST_PADDING = 6;

/** Offscreen spacers preserve the native scrollbar and full result count. */
export function resultWindow(firstVisible: number, count: number): { start: number; end: number } {
  const first = Math.min(firstVisible, Math.max(0, count - MAX_VISIBLE_ROWS));
  return {
    start: Math.max(0, first - OVERSCAN),
    end: Math.min(count, first + MAX_VISIBLE_ROWS + OVERSCAN),
  };
}

/** Scroll the nearest edge into view even when the selected row isn't mounted. */
export function selectionScrollTop(index: number, scrollTop: number, height: number): number {
  const top = index * ROW_HEIGHT;
  const bottom = top + ROW_HEIGHT + 2 * LIST_PADDING;
  return Math.max(0, Math.min(top, Math.max(scrollTop, bottom - height)));
}
