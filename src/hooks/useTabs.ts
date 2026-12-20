import { useEffect, useState } from 'react';
import type { PaletteSnapshot } from '../types/messages';
import { sendRpc, subscribeSnapshot } from '../services/messaging';

const EMPTY_SNAPSHOT: PaletteSnapshot = { tabs: [], mru: [] };

/**
 * Subscribes to the browser snapshot (open tabs + MRU order).
 *
 * On mount it opens a live snapshot port and requests a fresh snapshot, then
 * stays in sync via port pushes while the palette remains open. When the
 * palette closes and unmounts, the port disconnects so the background worker
 * performs zero broadcast work while idle.
 *
 * The returned `tabs` array keeps a stable reference until the background sends
 * a new snapshot, which lets the Fuse index be reused across keystrokes.
 */
export function useTabs(): PaletteSnapshot | undefined {
  const [snapshot, setSnapshot] = useState<PaletteSnapshot>();

  useEffect(() => {
    let active = true;
    const unsubscribe = subscribeSnapshot((next) => {
      if (active) setSnapshot(next);
    });

    sendRpc({ type: 'GET_SNAPSHOT' })
      .then((next = EMPTY_SNAPSHOT) => {
        if (active) setSnapshot(next);
      })
      .catch((error: unknown) => {
        console.error('[Palette] failed to load tabs', error);
        if (active) setSnapshot((current) => current ?? EMPTY_SNAPSHOT);
      });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  return snapshot;
}
