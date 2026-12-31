import { activateTab } from './tabsService';
import { getSettings, normalizeDuplicateUrlWhitelist, setSettings } from '../services/settings';
import { isNewTabUrl, urlIdentityWithoutQuery } from '../utils/url';

/** Newly created tabs that have not yet landed on a unique URL. */
const pendingNewTabs = new Set<number>();
const inFlight = new Set<number>();

/**
 * If a newly opened tab targets a URL that is already open (ignoring query
 * params), focus the existing tab and close the new one.
 */
export function registerDuplicateUrlGuard(): void {
  chrome.tabs.onCreated.addListener((tab) => {
    if (tab.id === undefined) return;
    pendingNewTabs.add(tab.id);
    void maybeFocusExistingUrl(tab.id);
  });

  chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
    if (!pendingNewTabs.has(tabId)) return;
    if (changeInfo.url === undefined && changeInfo.status === undefined) return;
    void maybeFocusExistingUrl(tabId);
  });

  chrome.tabs.onRemoved.addListener((tabId) => {
    pendingNewTabs.delete(tabId);
    inFlight.delete(tabId);
  });
}

async function maybeFocusExistingUrl(tabId: number): Promise<void> {
  if (!pendingNewTabs.has(tabId) || inFlight.has(tabId)) return;
  inFlight.add(tabId);

  try {
    const tab = await chrome.tabs.get(tabId);
    const url = tabUrl(tab);
    if (url === '' || isNewTabUrl(url)) return;

    const identity = urlIdentityWithoutQuery(url);
    if (identity === undefined) {
      pendingNewTabs.delete(tabId);
      return;
    }

    if (await isDuplicateUrlWhitelisted(identity)) {
      pendingNewTabs.delete(tabId);
      return;
    }

    const existing = await findExistingTab(tab, identity);
    if (existing?.id === undefined) {
      pendingNewTabs.delete(tabId);
      return;
    }

    // Keep the older tab when two duplicates appear at once.
    if (existing.id > tabId) {
      pendingNewTabs.delete(tabId);
      return;
    }

    pendingNewTabs.delete(tabId);
    await activateTab(existing.id, existing.windowId);
    try {
      await chrome.tabs.remove(tabId);
    } catch {
      // Already closed — ignore.
    }
  } catch {
    pendingNewTabs.delete(tabId);
  } finally {
    inFlight.delete(tabId);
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
