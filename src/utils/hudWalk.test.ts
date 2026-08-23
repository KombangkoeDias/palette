import { describe, expect, it } from 'vitest';
import { allWalkModifiersHeld, isModifierEvent, type ChordModifiers } from '../services/settings';
import {
  shouldAcceptHudShow,
  shouldDismissHudOnOtherTab,
  shouldEndHudWalk,
  shouldEndHudWalkOnPointer,
} from './hudWalk';

const cmdChord: ChordModifiers = { ctrl: false, meta: true, alt: false, shift: false };

function keyEvent(init: {
  key: string;
  code?: string;
  meta?: boolean;
}): KeyboardEvent {
  const meta = init.meta === true;
  return {
    key: init.key,
    code: init.code ?? '',
    getModifierState(name: string) {
      return name === 'Meta' && meta;
    },
  } as KeyboardEvent;
}

describe('shouldAcceptHudShow', () => {
  it('ignores a stale show after dismiss', () => {
    expect(shouldAcceptHudShow(3, 5, 5)).toBe(false);
  });

  it('accepts the next step in an active walk', () => {
    expect(shouldAcceptHudShow(6, 5, 5)).toBe(true);
  });

  it('accepts the first show of a walk', () => {
    expect(shouldAcceptHudShow(1, 0, 0)).toBe(true);
  });

  it('rejects a stale show whose token is behind the dismissed walk', () => {
    expect(shouldAcceptHudShow(1, 50, 50)).toBe(false);
  });
});

describe('shouldDismissHudOnOtherTab', () => {
  it('does not dismiss when the walk stays on the same tab', () => {
    expect(shouldDismissHudOnOtherTab(12, 12)).toBe(false);
  });

  it('dismisses the previous tab when walking to a different tab', () => {
    expect(shouldDismissHudOnOtherTab(12, 99)).toBe(true);
  });

  it('does not dismiss when no HUD is showing yet', () => {
    expect(shouldDismissHudOnOtherTab(undefined, 99)).toBe(false);
  });
});

describe('shouldEndHudWalk', () => {
  it('does not end on comma/period keyup even if Meta looks released (macOS quirk)', () => {
    const commaUp = keyEvent({ key: ',', meta: false });
    expect(shouldEndHudWalk(true, cmdChord, commaUp)).toBe(false);
    expect(isModifierEvent(commaUp)).toBe(false);
  });

  it('ends when Cmd/Meta is released', () => {
    expect(shouldEndHudWalk(true, cmdChord, keyEvent({ key: 'Meta', code: 'MetaLeft', meta: false }))).toBe(
      true,
    );
  });

  it('ends when Notion reports MetaLeft instead of key Meta', () => {
    expect(
      shouldEndHudWalk(true, cmdChord, keyEvent({ key: 'Unidentified', code: 'MetaLeft', meta: false })),
    ).toBe(true);
  });

  it('stays open while Cmd is still held', () => {
    expect(shouldEndHudWalk(true, cmdChord, keyEvent({ key: 'Meta', code: 'MetaLeft', meta: true }))).toBe(
      false,
    );
    expect(allWalkModifiersHeld(cmdChord, keyEvent({ key: 'Meta', meta: true }))).toBe(true);
  });

  it('does nothing when the HUD is not visible', () => {
    expect(shouldEndHudWalk(false, cmdChord, keyEvent({ key: 'Meta', meta: false }))).toBe(false);
  });
});

describe('shouldEndHudWalkOnPointer', () => {
  it('closes when a pointer event sees Cmd released (Notion swallowed keyup)', () => {
    expect(shouldEndHudWalkOnPointer(true, cmdChord, { getModifierState: () => false })).toBe(true);
  });

  it('stays open if Cmd is still held during pointermove', () => {
    expect(
      shouldEndHudWalkOnPointer(true, cmdChord, {
        getModifierState: (key) => key === 'Meta',
      }),
    ).toBe(false);
  });
});
