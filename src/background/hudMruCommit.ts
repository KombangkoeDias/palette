import type { ChordModifiers } from '../services/settings';
import { isTrackableUrl, recordUrl } from './mruService';
import { markMruRecorded } from './mruClock';
import { scheduleSnapshotBroadcast } from './snapshotBroadcast';
import { resetWalkState } from './tabHistoryService';
import { HUD_WALK_SESSION_KEY } from '../constants/hudWalk';

const SESSION_KEY = HUD_WALK_SESSION_KEY;
const TOKEN_KEY = 'palette:hudWalkToken';

export interface HudWalkSessionState {
  active: true;
  tabId: number;
  modifiers: ChordModifiers;
  /** False until SHOW_TAB_SWITCHER is sent — blocks premature commit from iframes. */
  shown: boolean;
  walkToken: number;
}

let pendingUrl: string | undefined;
let pendingTabId: number | undefined;
let expectedHudTabId: number | undefined;
/** Tab currently displaying the HUD overlay (at most one). */
let hudVisibleTabId: number | undefined;
let hudWalkToken = 0;
let tokenHydrated = false;
let currentSessionState: HudWalkSessionState | undefined;

async function writeHudWalkSession(state: HudWalkSessionState | undefined): Promise<void> {
  currentSessionState = state;
  if (state === undefined) {
    await chrome.storage.session.remove(SESSION_KEY);
    return;
  }
  await chrome.storage.session.set({ [SESSION_KEY]: state });
}

/**
 * Marks the next tab activation as a HUD fly-by and queues it for MRU commit
 * when the walk ends. Must run before {@link chrome.tabs.update} so
 * `tabs.onActivated` sees {@link isHudActivation} as true.
 */
export async function prepareHudWalkStep(
  tabId: number,
  url: string,
  modifiers: ChordModifiers,
): Promise<number> {
  const walkToken = await nextWalkToken();
  expectedHudTabId = tabId;
  pendingTabId = tabId;
  pendingUrl = url || undefined;
  await writeHudWalkSession({
    active: true,
    tabId,
    modifiers,
    shown: false,
    walkToken,
  });
  return walkToken;
}

async function nextWalkToken(): Promise<number> {
  if (!tokenHydrated) {
    const stored = await chrome.storage.session.get(TOKEN_KEY);
    const prev = typeof stored[TOKEN_KEY] === 'number' ? stored[TOKEN_KEY] : hudWalkToken;
    hudWalkToken = Math.max(prev, hudWalkToken);
    tokenHydrated = true;
  }
  const next = hudWalkToken + 1;
  hudWalkToken = next;
  await chrome.storage.session.set({ [TOKEN_KEY]: next });
  return next;
}

/** Allows iframe keyboard handlers to commit only after the HUD is visible. */
export async function markHudWalkShown(walkToken: number): Promise<void> {
  let current = currentSessionState;
  if (current === undefined) {
    const stored = await chrome.storage.session.get(SESSION_KEY);
    current = stored[SESSION_KEY] as HudWalkSessionState | undefined;
  }
  if (current?.walkToken !== walkToken) return;
  await writeHudWalkSession({ ...current, shown: true });
}

/** Keep the queued HUD URL current while the settled tab is still loading. */
export function updatePendingHudUrl(tabId: number, url: string): void {
  if (tabId !== expectedHudTabId) return;
  if (!isTrackableUrl(url)) return;
  pendingUrl = url;
}

/** Commits the pending HUD walk when the user releases the walk chord. */
export async function commitHudWalkNow(): Promise<boolean> {
  const tabIdToRecord = pendingTabId;
  let urlToRecord = pendingUrl;
  pendingTabId = undefined;
  pendingUrl = undefined;
  expectedHudTabId = undefined;
  hudVisibleTabId = undefined;
  await writeHudWalkSession(undefined);

  if (tabIdToRecord === undefined) return false;

  // Prefer the live URL — SPA sites often rewrite after the walk step started.
  try {
    const tab = await chrome.tabs.get(tabIdToRecord);
    const live = tab.url ?? tab.pendingUrl ?? '';
    if (isTrackableUrl(live)) urlToRecord = live;
  } catch {
    // Tab closed — fall through to the queued URL.
  }

  if (urlToRecord === undefined || !isTrackableUrl(urlToRecord)) return false;

  await recordUrl(urlToRecord);
  markMruRecorded();
  scheduleSnapshotBroadcast();
  await resetWalkState();
  return true;
}

/** True when `tabId` is a programmatic HUD step — skip immediate MRU recording. */
export function isHudActivation(tabId: number): boolean {
  return tabId === expectedHudTabId;
}

/** Tab id waiting for HUD MRU commit, if any. */
export function getPendingHudTabId(): number | undefined {
  return pendingTabId;
}

/** Tab currently showing the HUD overlay, if any. */
export function getHudVisibleTabId(): number | undefined {
  return hudVisibleTabId;
}

/** Records which tab is displaying the HUD (exactly one at a time). */
export function setHudVisibleTabId(tabId: number | undefined): void {
  hudVisibleTabId = tabId;
}

/** Clears a pending HUD commit without recording MRU. */
export function cancelHudWalkCommit(): void {
  pendingTabId = undefined;
  pendingUrl = undefined;
  expectedHudTabId = undefined;
  hudVisibleTabId = undefined;
  void writeHudWalkSession(undefined);
}

/** True while a HUD walk is waiting to commit. */
export function hasPendingHudWalkCommit(): boolean {
  return expectedHudTabId !== undefined;
}
