import { SNAPSHOT_PORT_NAME, type BackgroundPush } from '../types/messages';
import { getMru } from './mruService';
import { getFocusedActiveTabId, queryAllTabs } from './tabsService';

const BROADCAST_DEBOUNCE_MS = 150;

const subscribers = new Set<chrome.runtime.Port>();
let broadcastTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Tracks open `<Palette>` UI ports so snapshot broadcasts only run while at
 * least one palette overlay is actually open.
 */
export function registerSnapshotPortListener(): void {
  chrome.runtime.onConnect.addListener((port) => {
    if (port.name !== SNAPSHOT_PORT_NAME) return;
    subscribers.add(port);
    port.onDisconnect.addListener(() => {
      subscribers.delete(port);
      if (subscribers.size === 0 && broadcastTimer !== undefined) {
        clearTimeout(broadcastTimer);
        broadcastTimer = undefined;
      }
    });
  });
}

/** Coalesces bursts of snapshot updates into a single broadcast for open palettes. */
export function scheduleSnapshotBroadcast(): void {
  if (subscribers.size === 0) return;
  if (broadcastTimer !== undefined) clearTimeout(broadcastTimer);
  broadcastTimer = setTimeout(() => {
    broadcastTimer = undefined;
    void broadcastSnapshot();
  }, BROADCAST_DEBOUNCE_MS);
}

async function broadcastSnapshot(): Promise<void> {
  if (subscribers.size === 0) return;

  const [tabs, mru] = await Promise.all([queryAllTabs(), getMru()]);
  if (subscribers.size === 0) return;

  let fallbackTabId: number | undefined;
  const needsFallback = [...subscribers].some((port) => port.sender?.tab?.id === undefined);
  if (needsFallback) {
    fallbackTabId = await getFocusedActiveTabId();
  }

  for (const port of [...subscribers]) {
    const currentTabId = port.sender?.tab?.id ?? fallbackTabId;
    const message: BackgroundPush = {
      type: 'SNAPSHOT_CHANGED',
      snapshot: { tabs, mru, currentTabId },
    };
    try {
      port.postMessage(message);
    } catch {
      subscribers.delete(port);
    }
  }
}
