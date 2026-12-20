import { useSyncExternalStore } from 'react';
import type { PaletteSnapshot } from '../types/messages';
import { getTabSnapshot, subscribeTabs } from '../services/tabSession';

/** Read a snapshot that may already be ready on the first render. */
export function useTabs(): PaletteSnapshot | undefined {
  return useSyncExternalStore(subscribeTabs, getTabSnapshot);
}
