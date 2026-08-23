import { describe, expect, it } from 'vitest';
import { peerIdsToMoveToWindow } from './groupingWindows';

describe('peerIdsToMoveToWindow', () => {
  it('moves same-domain tabs from other windows onto the navigating tab window', () => {
    expect(
      peerIdsToMoveToWindow(
        [
          { id: 1, windowId: 10 },
          { id: 2, windowId: 20 },
          { id: 3, windowId: 20 },
        ],
        10,
      ),
    ).toEqual([2, 3]);
  });

  it('does not move tabs that are already in the navigating tab window', () => {
    expect(
      peerIdsToMoveToWindow(
        [
          { id: 1, windowId: 10 },
          { id: 2, windowId: 10 },
        ],
        10,
      ),
    ).toEqual([]);
  });
});
