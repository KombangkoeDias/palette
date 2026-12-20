import { describe, expect, it } from 'vitest';
import { resultWindow, ROW_HEIGHT, selectionScrollTop } from './resultWindow';

describe('windowed search results', () => {
  it('bounds initial and scrolled rows while covering the viewport', () => {
    expect(resultWindow(0, 3)).toEqual({ start: 0, end: 3 });
    for (const first of [0, 63, 490, 499]) {
      const { start, end } = resultWindow(first, 500);
      expect(start).toBeLessThanOrEqual(first);
      expect(end).toBeGreaterThanOrEqual(Math.min(500, first + 10));
      expect(end - start).toBeLessThanOrEqual(18);
    }
  });

  it('clamps stale offsets when a query shrinks the list', () => {
    expect(resultWindow(450, 1)).toEqual({ start: 0, end: 1 });
    expect(resultWindow(450, 0)).toEqual({ start: 0, end: 0 });
  });

  it('keeps visible selections still and scrolls to distant keyboard selections', () => {
    const height = 325;
    expect(selectionScrollTop(4, 0, height)).toBe(0);
    const bottom = selectionScrollTop(119, 0, height);
    expect(bottom + height).toBe(120 * ROW_HEIGHT + 12);
    expect(resultWindow(Math.floor(bottom / ROW_HEIGHT), 120).end).toBe(120);
    expect(selectionScrollTop(0, bottom, height)).toBe(0);
  });
});
