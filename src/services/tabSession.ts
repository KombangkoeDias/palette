import type { PaletteSnapshot } from '../types/messages';
import { sendRpc, subscribeSnapshot } from './messaging';

interface Session {
  snapshot?: PaletteSnapshot;
  disconnect: () => void;
}

// One overlay per document. The native field and React share a single live
// request, not a cache across opens: closed tabs must never be selectable.
let session: Session | undefined;
const listeners = new Set<() => void>();

export function getTabSnapshot(): PaletteSnapshot | undefined {
  return session?.snapshot;
}

export function startTabSession(): void {
  if (session) return;

  const publish = (snapshot: PaletteSnapshot): void => {
    if (session !== current) return;
    current.snapshot = snapshot;
    for (const notify of listeners) notify();
  };

  // Subscribe first so changes during the dynamic import aren't missed.
  const current: Session = { disconnect: subscribeSnapshot(publish) };
  session = current;
  void sendRpc({ type: 'GET_SNAPSHOT' })
    .then((snapshot = { tabs: [], mru: [] }) => {
      // A live update can beat a delayed response to the initial read.
      if (!current.snapshot) publish(snapshot);
    })
    .catch((error: unknown) => {
      if (session !== current || current.snapshot) return;
      console.error('[Palette] failed to load tabs', error);
      publish({ tabs: [], mru: [] });
    });
}

export function stopTabSession(): void {
  const previous = session;
  session = undefined;
  previous?.disconnect();
}

/** React adopts a pending cold open, or starts a fresh session on reopen. */
export function subscribeTabs(notify: () => void): () => void {
  listeners.add(notify);
  startTabSession();
  return () => {
    listeners.delete(notify);
    if (listeners.size === 0) stopTabSession();
  };
}
