import { activateTab } from './tabsService';
import { getSettings, normalizeDuplicateUrlWhitelist, setSettings } from '../services/settings';
import { isNewTabUrl, urlIdentityWithoutQuery } from '../utils/url';

/** Last URL identity seen for each tab, ignoring query strings. */
const lastIdentity = new Map<number, string>();
const inFlight = new Set<number>();
const recheck = new Set<number>();
let seeded: Promise<void> | undefined;
/** Serializes duplicate checks so two tabs cannot close each other. */
let checks: Promise<void> = Promise.resolve();

/**
 * If a tab opens or navigates to a URL that is already open (ignoring query
 * params), keep that tab and close the earlier matching tabs. Query-only
 * changes on the same tab stay put.
 */
export function registerDuplicateUrlGuard(): void {
  seeded = seedIdentities();

  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.id === undefined) return;
    // A new tab must be checked even if startup seeding already saw its URL.
    lastIdentity.delete(tab.id);
    scheduleReuseCheck(tab.id, true);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (changeInfo.url === undefined && changeInfo.status === undefined) return;
    scheduleReuseCheck(tabId);
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    lastIdentity.delete(tabId);
    inFlight.delete(tabId);
    recheck.delete(tabId);
  });
}

function scheduleReuseCheck(tabId: number, force = false): void {
  checks = checks.then(
    () => maybeReuseExistingUrl(tabId, force),
    () => maybeReuseExistingUrl(tabId, force),
  );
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

    const existing = await findExistingTabs(tab, identity);
    if (existing.length === 0) return;

    // Keep the tab that just opened or navigated, even if it has a lower id.
    await activateTab(tabId, tab.windowId);
    for (const match of existing) {
      if (match.id === undefined) continue;
      try {
        await chrome.tabs.remove(match.id);
      } catch {
        // Already closed — ignore.
      }
    }
  } catch {
    // Tab closed mid-check — ignore.
  } finally {
    inFlight.delete(tabId);
    if (recheck.delete(tabId)) scheduleReuseCheck(tabId, force);
  }
}

async function findExistingTabs(
  tab: chrome.tabs.Tab,
  identity: string,
): Promise<chrome.tabs.Tab[]> {
  const tabs = await chrome.tabs.query({});
  return tabs.filter((candidate) => {
    if (candidate.id === undefined || candidate.id === tab.id) return false;
    if (candidate.incognito !== tab.incognito) return false;
    return urlIdentityWithoutQuery(tabUrl(candidate)) === identity;
  });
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
