import { activateTab } from './tabsService';
import { getSettings, normalizeDuplicateUrlWhitelist, setSettings } from '../services/settings';
import { isNewTabUrl, urlIdentityWithoutQuery } from '../utils/url';

/** Last URL identity seen for each tab, ignoring query strings. */
const lastIdentity = new Map<number, string>();
const inFlight = new Set<number>();
const recheck = new Set<number>();
let seeded: Promise<void> | undefined;

/**
 * If a tab opens or navigates to a URL that is already open (ignoring query
 * params), focus the existing tab. Query-only changes on the same tab stay put.
 */
export function registerDuplicateUrlGuard(): void {
  seeded = seedIdentities();

  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.id === undefined) return;
    // A new tab must be checked even if startup seeding already saw its URL.
    lastIdentity.delete(tab.id);
    void maybeReuseExistingUrl(tab.id, true);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url === undefined && changeInfo.status === undefined) return;
    void maybeReuseExistingUrl(tabId);
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    lastIdentity.delete(tabId);
    inFlight.delete(tabId);
    recheck.delete(tabId);
  });
}

async function seedIdentities(): Promise<void> {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id === undefined) continue;
      const identity = urlIdentityWithoutQuery(tabUrl(tab));
      if (identity !== undefined) lastIdentity.set(tab.id, identity);
    }
  } catch {
    // Tabs unavailable during startup — later updates will fill the map.
  }
}

async function maybeReuseExistingUrl(tabId: number, force = false): Promise<void> {
  if (inFlight.has(tabId)) {
    recheck.add(tabId);
    return;
  }
  inFlight.add(tabId);

  try {
    await seeded;
    const tab = await chrome.tabs.get(tabId);
    const url = tabUrl(tab);
    if (url === '' || isNewTabUrl(url)) return;

    const identity = urlIdentityWithoutQuery(url);
    if (identity === undefined) {
      lastIdentity.delete(tabId);
      return;
    }

    const previous = lastIdentity.get(tabId);
    lastIdentity.set(tabId, identity);
    // Reloads and query-only edits keep the same identity, including refining a search.
    if (!force && previous === identity) return;

    if (await isDuplicateUrlWhitelisted(identity)) return;

    const existing = await findExistingTab(tab, identity);
    if (existing?.id === undefined) return;

    // Keep the older tab when two duplicates appear at once.
    if (existing.id > tabId) return;

    await activateTab(existing.id, existing.windowId);
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Already closed — ignore.
    }
  } catch {
    // Tab closed mid-check — ignore.
  } finally {
    inFlight.delete(tabId);
    if (recheck.delete(tabId)) void maybeReuseExistingUrl(tabId, force);
  }
}

async function findExistingTab(
  tab: chrome.tabs.Tab,
  identity: string,
): Promise<chrome.tabs.Tab | undefined> {
  const tabs = await chrome.tabs.query({});
  const matches = tabs.filter((candidate) => {
    if (candidate.id === undefined || candidate.id === tab.id) return false;
    if (candidate.incognito !== tab.incognito) return false;
    return urlIdentityWithoutQuery(tabUrl(candidate)) === identity;
  });
  if (matches.length === 0) return undefined;
  return matches.reduce((best, candidate) =>
    (candidate.lastAccessed ?? 0) > (best.lastAccessed ?? 0) ? candidate : best,
  );
}

function tabUrl(tab: chrome.tabs.Tab): string {
  if (tab.pendingUrl !== undefined && tab.pendingUrl !== '') return tab.pendingUrl;
  return tab.url ?? '';
}

async function isDuplicateUrlWhitelisted(identity: string): Promise<boolean> {
  const settings = await getSettings();
  return settings.duplicateUrlWhitelist.includes(identity);
}

/** Adds the focused tab's URL identity to the settings whitelist. */
export async function whitelistFocusedTabUrl(): Promise<{ ok: true; identity?: string }> {
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    const identity = urlIdentityWithoutQuery(tab === undefined ? '' : tabUrl(tab));
    if (identity === undefined) return { ok: true };

    const settings = await getSettings();
    if (settings.duplicateUrlWhitelist.includes(identity)) {
      return { ok: true, identity };
    }

    await setSettings({
      ...settings,
      duplicateUrlWhitelist: normalizeDuplicateUrlWhitelist([
        ...settings.duplicateUrlWhitelist,
        identity,
      ]),
    });
    return { ok: true, identity };
  } catch {
    return { ok: true };
  }
}
