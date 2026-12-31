import { getSettings } from '../services/settings';
import { getHostname } from '../utils/url';
import { peerIdsToMoveToWindow } from '../utils/groupingWindows';

/**
 * Domain-based tab grouping: when a tab navigates to an http(s) URL, place it in
 * a native Chrome tab group labeled and colored by domain. When same-domain tabs
 * already live in another window, those tabs are moved into the navigating tab's
 * window (the group follows the new tab, not the other way around).
 */

const TAB_GROUP_ID_NONE = -1;
const CLEANUP_DEBOUNCE_MS = 100;

const GROUP_COLORS = [
  'blue',
  'red',
  'green',
  'yellow',
  'pink',
  'purple',
  'cyan',
  'orange',
  'grey',
] as unknown as readonly chrome.tabGroups.Color[];

const FALLBACK_GROUP_COLOR = 'blue' as unknown as chrome.tabGroups.Color;

/** Tabs currently being grouped — prevents re-entrancy from our own move/group events. */
const inFlight = new Set<number>();
let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

/** Returns true when a tab can be placed in a domain group. */
function isGroupableTab(tab: chrome.tabs.Tab): boolean {
  if (tab.pinned) return false;
  const url = tab.url ?? tab.pendingUrl ?? '';
  if (url === '' || url === 'about:blank') return false;
  return url.startsWith('https://') || url.startsWith('http://');
}

function tabDomain(tab: chrome.tabs.Tab): string {
  return getHostname(tab.url ?? tab.pendingUrl ?? '');
}

/** Stable group color derived from the domain string. */
export function colorForDomain(domain: string): chrome.tabGroups.Color {
  let hash = 0;
  for (let i = 0; i < domain.length; i++) {
    hash = (hash * 31 + domain.charCodeAt(i)) | 0;
  }
  return GROUP_COLORS[Math.abs(hash) % GROUP_COLORS.length] ?? FALLBACK_GROUP_COLOR;
}

async function findSameDomainTabs(domain: string, excludeId: number): Promise<chrome.tabs.Tab[]> {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((tab) => {
    if (tab.id === undefined || tab.id === excludeId) return false;
    if (!isGroupableTab(tab)) return false;
    return tabDomain(tab) === domain;
  });
}

async function findSameDomainTabsInWindow(
  domain: string,
  windowId: number,
): Promise<chrome.tabs.Tab[]> {
  const tabs = await chrome.tabs.query({ windowId });
  return tabs.filter((tab) => isGroupableTab(tab) && tabDomain(tab) === domain);
}

async function isAlreadyGrouped(tab: chrome.tabs.Tab, domain: string): Promise<boolean> {
  if (tab.groupId === TAB_GROUP_ID_NONE) return false;
  try {
    const group = await chrome.tabGroups.get(tab.groupId);
    return group.title === domain;
  } catch {
    return false;
  }
}

/**
 * Moves same-domain peers from other windows into `targetWindowId`, preserving
 * relative order. Marks peers in-flight so our own moves don't re-enter.
 */
async function movePeersToWindow(
  peers: readonly chrome.tabs.Tab[],
  targetWindowId: number,
): Promise<boolean> {
  const toMoveIds = peerIdsToMoveToWindow(peers, targetWindowId);
  if (toMoveIds.length === 0) return false;

  for (const id of toMoveIds) {
    inFlight.add(id);
  }
  try {
    await chrome.tabs.move(toMoveIds, { windowId: targetWindowId, index: -1 });
    return true;
  } finally {
    for (const id of toMoveIds) {
      inFlight.delete(id);
    }
  }
}

function toNonEmptyTuple(ids: readonly number[]): [number, ...number[]] | undefined {
  const first = ids[0];
  if (first === undefined) return undefined;
  return ids.length === 1 ? [first] : [first, ...ids.slice(1)];
}

async function ensureDomainGroup(
  domain: string,
  tabsInWindow: readonly chrome.tabs.Tab[],
  windowId: number,
): Promise<void> {
  const tabIds = tabsInWindow
    .map((tab) => tab.id)
    .filter((id): id is number => id !== undefined);
  const idsTuple = toNonEmptyTuple(tabIds);
  if (idsTuple === undefined) return;

  const groups = await chrome.tabGroups.query({ windowId });
  const groupById = new Map(groups.map((group) => [group.id, group]));
  let existingGroupId: number | undefined;
  for (const group of groups) {
    if (group.title === domain) {
      existingGroupId = group.id;
      break;
    }
  }

  // Ungroup tabs that inherited a mismatched group (e.g. "open link in new tab").
  const mismatchedIds: number[] = [];
  for (const tab of tabsInWindow) {
    if (tab.id === undefined || tab.groupId === TAB_GROUP_ID_NONE) continue;
    const currentGroup = groupById.get(tab.groupId);
    if (currentGroup?.title !== domain) {
      mismatchedIds.push(tab.id);
    }
  }

  const mismatchedTuple = toNonEmptyTuple(mismatchedIds);
  if (mismatchedTuple !== undefined) {
    try {
      await chrome.tabs.ungroup(mismatchedTuple);
    } catch {
      // Tab or group changed — ignore.
    }
  }

  const groupOptions: chrome.tabs.GroupOptions = { tabIds: idsTuple };
  if (existingGroupId !== undefined) groupOptions.groupId = existingGroupId;

  const groupId = await chrome.tabs.group(groupOptions);

  await chrome.tabGroups.update(groupId, {
    title: domain,
    color: colorForDomain(domain),
  });
}

/**
 * On navigation: place the tab in a native Chrome group for its domain. When
 * same-domain tabs already exist elsewhere, move them into this tab's window.
 */
export async function handleTabNavigation(tabId: number): Promise<void> {
  if (inFlight.has(tabId)) return;

  const settings = await getSettings();
  if (!settings.groupByDomain) return;

  inFlight.add(tabId);
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!isGroupableTab(tab)) return;

    const domain = tabDomain(tab);
    if (domain === '') return;

    const peers = await findSameDomainTabs(domain, tabId);
    const targetWindowId = tab.windowId;
    const peersElsewhere = peers.some((peer) => peer.windowId !== targetWindowId);

    // Already in the right domain group in this window, and nothing to pull in.
    if (!peersElsewhere && (await isAlreadyGrouped(tab, domain))) return;

    const movedAny = await movePeersToWindow(peers, targetWindowId);

    const sameDomainInTarget = movedAny
      ? await findSameDomainTabsInWindow(domain, targetWindowId)
      : peers.filter((peer) => peer.windowId === targetWindowId);

    const tabsToGroup = [...sameDomainInTarget];
    if (tab.id !== undefined && !tabsToGroup.some((entry) => entry.id === tab.id)) {
      tabsToGroup.push(tab);
    }

    await ensureDomainGroup(domain, tabsToGroup, targetWindowId);

    if (tab.active && tab.id !== undefined) {
      await chrome.tabs.update(tab.id, { active: true });
    }
  } catch (error: unknown) {
    console.error('[Palette] domain grouping failed', error);
  } finally {
    inFlight.delete(tabId);
  }
}

/** Re-applies domain grouping to every groupable tab in `windowId`. */
export async function regroupWindowByDomain(windowId: number): Promise<void> {
  const settings = await getSettings();
  if (!settings.groupByDomain) return;

  const tabs = await chrome.tabs.query({ windowId });
  const byDomain = new Map<string, chrome.tabs.Tab[]>();
  for (const tab of tabs) {
    if (!isGroupableTab(tab) || tab.id === undefined) continue;
    const domain = tabDomain(tab);
    if (domain === '') continue;
    const bucket = byDomain.get(domain) ?? [];
    bucket.push(tab);
    byDomain.set(domain, bucket);
  }

  for (const [domain, domainTabs] of byDomain) {
    await ensureDomainGroup(domain, domainTabs, windowId);
  }
}

/** Coalesces singleton-group cleanup across bursts of tab removals/detaches. */
export function scheduleSingletonGroupCleanup(): void {
  if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
  cleanupTimer = setTimeout(() => {
    cleanupTimer = undefined;
    void cleanupSingletonGroups();
  }, CLEANUP_DEBOUNCE_MS);
}

/** Ungroups accidental singletons; keeps intentional single-tab domain groups. */
export async function cleanupSingletonGroups(): Promise<void> {
  const [settings, tabs] = await Promise.all([getSettings(), chrome.tabs.query({})]);
  const groupCounts = new Map<number, number>();
  const loneTabByGroup = new Map<number, chrome.tabs.Tab>();

  for (const tab of tabs) {
    if (tab.groupId === TAB_GROUP_ID_NONE) continue;
    const nextCount = (groupCounts.get(tab.groupId) ?? 0) + 1;
    groupCounts.set(tab.groupId, nextCount);
    if (nextCount === 1) {
      loneTabByGroup.set(tab.groupId, tab);
    } else {
      loneTabByGroup.delete(tab.groupId);
    }
  }

  if (loneTabByGroup.size === 0) return;

  const groupTitleById = new Map<number, string | undefined>();
  if (settings.groupByDomain) {
    const groups = await chrome.tabGroups.query({});
    for (const group of groups) {
      groupTitleById.set(group.id, group.title);
    }
  }

  const toUngroup: number[] = [];
  for (const [groupId, lone] of loneTabByGroup) {
    if (lone.id === undefined) continue;
    if (
      settings.groupByDomain &&
      isGroupableTab(lone) &&
      groupTitleById.get(groupId) === tabDomain(lone)
    ) {
      continue;
    }
    toUngroup.push(lone.id);
  }

  const ungroupTuple = toNonEmptyTuple(toUngroup);
  if (ungroupTuple === undefined) return;

  try {
    await chrome.tabs.ungroup(ungroupTuple);
  } catch {
    // Group may have changed — fall back to per-tab ungroup.
    for (const id of toUngroup) {
      try {
        await chrome.tabs.ungroup(id);
      } catch {
        // Ignore vanished tabs.
      }
    }
  }
}
