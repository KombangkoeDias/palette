export type MacSlotCount = 1 | 2 | 3 | 4;

export type MacSlotSide =
  | 'full'
  | 'left'
  | 'middle'
  | 'right'
  | 'topLeft'
  | 'topRight'
  | 'bottomLeft'
  | 'bottomRight';

/** One snap target: a desktop, display, and region of that display. */
export interface MacSlot {
  number: number;
  desktop: number;
  displayId: string;
  displayName: string;
  side: MacSlotSide;
  spaceId: string;
  label: string;
}

export interface MacDisplaySlots {
  id: string;
  name: string;
  slotCount: MacSlotCount;
}

export function parseMacSlotCount(value: unknown): MacSlotCount {
  return value === 1 || value === 3 || value === 4 ? value : 2;
}

export function parseMacSlotSide(value: unknown): MacSlotSide {
  switch (value) {
    case 'full':
    case 'left':
    case 'middle':
    case 'right':
    case 'topLeft':
    case 'topRight':
    case 'bottomLeft':
    case 'bottomRight':
      return value;
    default:
      return 'left';
  }
}

export interface MacHelperStatus {
  connected: boolean;
  trusted: boolean;
  slots: MacSlot[];
  displays: MacDisplaySlots[];
}

export interface ChromeWindowBounds {
  left: number;
  top: number;
  width: number;
  height: number;
}
