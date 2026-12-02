import { getHostname } from '../utils/url';

/**
 * Persists the Most-Recently-Used (MRU) tab history and per-URL visit counts in
 * `chrome.storage.local`, backed by an in-memory cache in the singleton service
 * worker so tab switches avoid repeated storage round-trips.
 *
 * History is keyed by URL rather than tab id because tab ids are not stable
 * across browser restarts, whereas a URL identifies the same destination over
 * time.
 */

const MRU_KEY = 'palette:mru';
const VISITS_KEY = 'palette:visits';
const HIDDEN_FREQUENT_KEY = 'palette:hidden-frequent';
const MAX_MRU_ENTRIES = 200;
const MAX_VISIT_URLS = 500;

interface VisitStats {
  count: number;
  lastAt: number;
}

interface MruCache {
  mru: string[];
  visits: Record<string, VisitStats>;
  visitCount: number;
  hiddenDomains: Set<string>;
}

let cache: MruCache | undefined;
let loadPromise: Promise<MruCache> | undefined;

function parseMru(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((entry): entry is string => typeof entry === 'string');
}

function parseVisits(raw: unknown): { visits: Record<string, VisitStats>; count: number } {
  if (typeof raw !== 'object' || raw === null) return { visits: {}, count: 0 };
  const visits: Record<string, VisitStats> = {};
  let count = 0;
  for (const [url, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof entry !== 'object' || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const visitCount = typeof record.count === 'number' ? record.count : 0;
    const lastAt = typeof record.lastAt === 'number' ? record.lastAt : 0;
    if (visitCount > 0) {
      visits[url] = { count: visitCount, lastAt };
      count++;
    }
  }
  return { visits, count };
}

function parseHiddenDomains(raw: unknown): Set<string> {
  if (!Array.isArray(raw)) return new Set();
  return new Set(
    raw.filter((entry): entry is string => typeof entry === 'string' && entry !== ''),
  );
}

async function ensureCache(): Promise<MruCache> {
  if (cache !== undefined) return cache;
  if (loadPromise !== undefined) return loadPromise;

  loadPromise = chrome.storage.local
    .get([MRU_KEY, VISITS_KEY, HIDDEN_FREQUENT_KEY])
    .then((stored) => {
      const mru = parseMru(stored[MRU_KEY]);
      const { visits, count } = parseVisits(stored[VISITS_KEY]);
      const hiddenDomains = parseHiddenDomains(stored[HIDDEN_FREQUENT_KEY]);
      cache = { mru, visits, visitCount: count, hiddenDomains };
      return cache;
    })
    .finally(() => {
      loadPromise = undefined;
    });

  return loadPromise;
}

function bumpVisit(state: MruCache, url: string): void {
  const prev = state.visits[url];
  if (prev === undefined) {
    state.visits[url] = { count: 1, lastAt: Date.now() };
    state.visitCount++;
  } else {
    state.visits[url] = { count: prev.count + 1, lastAt: Date.now() };
  }

  // Only sort & trim when inserting a brand-new URL pushes us past the cap.
  if (state.visitCount > MAX_VISIT_URLS) {
    const entries = Object.entries(state.visits).sort(
      (a, b) => b[1].count - a[1].count || b[1].lastAt - a[1].lastAt,
    );
    const kept = entries.slice(0, MAX_VISIT_URLS);
    state.visits = Object.fromEntries(kept);
    state.visitCount = kept.length;
  }
}

/** URLs we track for frequency (normal web pages only). */
export function isTrackableUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://');
}

/** Reads the ordered MRU URL list. Returns an empty list when unset/corrupt. */
export async function getMru(): Promise<string[]> {
  const state = await ensureCache();
  return state.mru;
}

/**
 * Records a URL visit: bumps MRU order and increments the per-URL visit counter.
 * Returns false when the URL is already the MRU head (no write needed).
 */
export async function recordUrl(url: string): Promise<boolean> {
  if (!isTrackableUrl(url)) return false;

  const state = await ensureCache();
  if (state.mru[0] === url) return false;

  const next = [url, ...state.mru.filter((entry) => entry !== url)].slice(0, MAX_MRU_ENTRIES);
  state.mru = next;
  bumpVisit(state, url);

  await chrome.storage.local.set({
    [MRU_KEY]: state.mru,
    [VISITS_KEY]: state.visits,
  });
  return true;
}

/**
 * Inserts a URL directly after the current MRU head — used when a tab loaded in
 * the background after the user had already moved on to a newer tab.
 */
export async function recordUrlAfterHead(url: string): Promise<void> {
  if (!isTrackableUrl(url)) return;

  const state = await ensureCache();
  const without = state.mru.filter((entry) => entry !== url);
  const head = without[0];
  const next =
    head === undefined ? [url] : [head, url, ...without.slice(1)].slice(0, MAX_MRU_ENTRIES);
  state.mru = next;
  bumpVisit(state, url);

  await chrome.storage.local.set({
    [MRU_KEY]: state.mru,
    [VISITS_KEY]: state.visits,
  });
}

/** URLs ranked by visit count, then recency. */
export async function getRankedVisits(
  limit: number,
): Promise<{ url: string; count: number; lastAt: number }[]> {
  const state = await ensureCache();
  return Object.entries(state.visits)
    .map(([url, stats]) => ({ url, count: stats.count, lastAt: stats.lastAt }))
    .sort((a, b) => b.count - a.count || b.lastAt - a.lastAt)
    .slice(0, limit);
}

/** Domains the user removed from the frequent-sites list. */
export async function getHiddenFrequentDomains(): Promise<Set<string>> {
  const state = await ensureCache();
  return new Set(state.hiddenDomains);
}

/** Removes a domain from frequent sites and clears its visit history. */
export async function removeFrequentSite(domain: string): Promise<void> {
  const host = domain.trim();
  if (host === '') return;

  const state = await ensureCache();
  state.hiddenDomains.add(host);

  const patch: Record<string, unknown> = {
    [HIDDEN_FREQUENT_KEY]: [...state.hiddenDomains],
  };

  let visitsChanged = false;
  for (const url of Object.keys(state.visits)) {
    if (getHostname(url) === host) {
      // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
      delete state.visits[url];
      state.visitCount--;
      visitsChanged = true;
    }
  }
  if (visitsChanged) {
    patch[VISITS_KEY] = state.visits;
  }

  const nextMru = state.mru.filter((url) => getHostname(url) !== host);
  if (nextMru.length !== state.mru.length) {
    state.mru = nextMru;
    patch[MRU_KEY] = nextMru;
  }

  await chrome.storage.local.set(patch);
}
