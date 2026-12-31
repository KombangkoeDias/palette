import { isTrackableUrl, recordUrl, recordUrlAfterHead } from './mruService';
import { markMruRecorded, getLastMruRecordAt } from './mruClock';
import { scheduleSnapshotBroadcast } from './snapshotBroadcast';
import {
  commitHudWalkNow,
  getHudVisibleTabId,
  getPendingHudTabId,
  isHudActivation,
  updatePendingHudUrl,
} from './hudMruCommit';
import { classifyUrlChange } from '../utils/mruUpdate';
import { sendToTab } from './pushMessaging';

/** Tabs activated before their URL was ready — keyed by tab id. */
const pendingActivations = new Map<number, number>();

/**
 * Tab the user is actually sitting on (not a HUD fly-by). SPA redirects on
 * this tab must keep updating MRU — Notion/Grafana often activate on an
 * intermediate URL, then replace it with the real page URL.
 */
let genuineActiveTabId: number | undefined;

/** Records a genuine tab visit and notifies open palettes of the new MRU order. */
export async function recordGenuineVisit(url: string): Promise<void> {
  if (!(await recordUrl(url))) return;
  markMruRecorded();
  scheduleSnapshotBroadcast();
}

export function markGenuineActiveTab(tabId: number): void {
  genuineActiveTabId = tabId;
}

/** True when `tabId` is the active tab of the focused window. */
export async function isFocusedTab(tabId: number): Promise<boolean> {
  try {
    const [focused] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    return focused?.id === tabId;
  } catch {
    return false;
  }
}

/** Records MRU for the focused window's active tab, e.g. after a window switch. */
export async function handleFocusedWindowMru(windowId: number): Promise<void> {
  if (windowId === chrome.windows.WINDOW_ID_NONE) return;
  try {
    const [tab] = await chrome.tabs.query({ active: true, windowId });
    if (tab?.id === undefined) return;
    await handleTabActivatedMru(tab.id, tab.url ?? tab.pendingUrl ?? '');
  } catch {
    // Window closed mid-switch — ignore.
  }
}

/** Records MRU for manual activations; skips fly-by HUD steps and unfocused tabs. */
export async function handleTabActivatedMru(tabId: number, url: string): Promise<void> {
  if (isHudActivation(tabId)) {
    pendingActivations.delete(tabId);
    return;
  }

  if (!(await isFocusedTab(tabId))) return;

  const dismissTargets = new Set<number>();
  const visibleHudTabId = getHudVisibleTabId();
  const pendingHudTabId = getPendingHudTabId();
  if (visibleHudTabId !== undefined) dismissTargets.add(visibleHudTabId);
  if (pendingHudTabId !== undefined) dismissTargets.add(pendingHudTabId);

  if (dismissTargets.size > 0) {
    await commitHudWalkNow();
    await Promise.all(
      [...dismissTargets]
        .filter((id) => id !== tabId)
        .map((id) => sendToTab(id, { type: 'DISMISS_HUD' })),
    );
  }

  genuineActiveTabId = tabId;

  if (isTrackableUrl(url)) {
    pendingActivations.delete(tabId);
    await recordGenuineVisit(url);
    return;
  }

  // Tab was focused but still loading — record once a trackable URL arrives.
  pendingActivations.set(tabId, Date.now());
}

/**
 * Records MRU when a focused tab's URL becomes known or changes (SPA redirects).
 * Reloads and URL changes on unfocused tabs are ignored.
 */
export async function handleTabUrlUpdatedMru(tabId: number, url: string): Promise<void> {
  const focused = await isFocusedTab(tabId);
  const action = classifyUrlChange({
    trackable: isTrackableUrl(url),
    hudActivation: isHudActivation(tabId),
    hasPendingActivation: pendingActivations.has(tabId),
    isGenuineActiveTab: focused && tabId === genuineActiveTabId,
  });

  if (action === 'ignore') return;

  if (action === 'update-hud-pending') {
    pendingActivations.delete(tabId);
    updatePendingHudUrl(tabId, url);
    return;
  }

  const activatedAt = pendingActivations.get(tabId);
  pendingActivations.delete(tabId);

  if (action === 'record-pending') {
    if (activatedAt === undefined) return;
    if (activatedAt >= getLastMruRecordAt()) {
      void recordGenuineVisit(url);
    } else {
      void recordGenuineVisitAfterHead(url);
    }
    return;
  }

  void recordGenuineVisit(url);
}

/** Safety net: load complete often lands after the last SPA URL rewrite. */
export async function handleTabCompleteMru(tabId: number, url: string): Promise<void> {
  if (!isTrackableUrl(url)) return;
  if (isHudActivation(tabId)) {
    updatePendingHudUrl(tabId, url);
    return;
  }
  if (!(await isFocusedTab(tabId))) return;
  if (tabId === genuineActiveTabId) {
    void recordGenuineVisit(url);
  }
}

export function clearPendingActivationMru(tabId: number): void {
  pendingActivations.delete(tabId);
  if (genuineActiveTabId === tabId) genuineActiveTabId = undefined;
}

async function recordGenuineVisitAfterHead(url: string): Promise<void> {
  await recordUrlAfterHead(url);
  markMruRecorded();
  scheduleSnapshotBroadcast();
}
