import { getSettings, onSettingsChanged } from '../services/settings';
import type { AutoCloseSettings } from '../types/settings';

const ALARM = 'palette:auto-close';
const STATE = 'palette:inactive-tabs';
interface Inactivity {
  since: number;
  active: boolean;
}
type InactivityMap = Record<string, Inactivity>;

export function shouldCloseTab(
  tab: chrome.tabs.Tab,
  since: number,
  now: number,
  settings: AutoCloseSettings,
): boolean {
  if (
    !settings.enabled ||
    tab.active ||
    (settings.excludePinned && tab.pinned) ||
    (settings.excludeAudible && tab.audible)
  )
    return false;
  // Browser pages and extension pages are always protected.
  let hostname: string;
  try {
    const url = new URL(tab.url ?? tab.pendingUrl ?? '');
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
    hostname = url.hostname.toLowerCase();
  } catch {
    return false;
  }
  if (
    settings.excludedDomains.some(
      (domain) => hostname === domain || hostname.endsWith(`.${domain}`),
    )
  ) {
    return false;
  }
  const multiplier =
    settings.unit === 'days' ? 86400000 : settings.unit === 'hours' ? 3600000 : 60000;
  return now - since >= settings.duration * multiplier;
}

/** Serialized scans retain timers across worker suspension in session storage. */
export function registerAutoClose(): void {
  let queue = Promise.resolve();
  let cachedState: InactivityMap | undefined;
  let alarmEnsured = false;
  let disabledCleanedUp = false;

  const scan = (closeExpired = false, activatedId?: number): void => {
    queue = queue
      .then(async () => {
        const { autoClose } = await getSettings();
        if (!autoClose.enabled) {
          if (!disabledCleanedUp) {
            await Promise.all([
              chrome.alarms.clear(ALARM),
              chrome.storage.session.remove(STATE),
            ]);
            cachedState = undefined;
            alarmEnsured = false;
            disabledCleanedUp = true;
          }
          return;
        }

        disabledCleanedUp = false;
        if (!alarmEnsured) {
          if (!(await chrome.alarms.get(ALARM))) {
            await chrome.alarms.create(ALARM, { periodInMinutes: 1 });
          }
          alarmEnsured = true;
        }

        if (cachedState === undefined) {
          const stored = await chrome.storage.session.get(STATE);
          cachedState = (stored[STATE] ?? {}) as InactivityMap;
        }

        const previous = cachedState;
        const next: InactivityMap = {};
        const now = Date.now();
        const tabs = await chrome.tabs.query({});
        for (const tab of tabs) {
          if (tab.id === undefined) continue;
          const old = previous[String(tab.id)];
          const since =
            !old || old.active || tab.active || tab.id === activatedId ? now : old.since;
          next[String(tab.id)] = { since, active: tab.active };
          if (!closeExpired || !shouldCloseTab(tab, since, now, autoClose)) continue;
          try {
            // Recheck activation and protection immediately before closing.
            const current = await chrome.tabs.get(tab.id);
            const latest = await getSettings();
            if (shouldCloseTab(current, since, Date.now(), latest.autoClose)) {
              await chrome.tabs.remove(tab.id);
              // The removal event schedules a scan that prunes this tab from storage.
            }
          } catch {
            // The tab may have closed while the scan was running.
          }
        }
        cachedState = next;
        await chrome.storage.session.set({ [STATE]: next });
      })
      .catch((error: unknown) => {
        console.error('[Palette] auto-close failed', error);
      });
  };
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARM) scan(true);
  });
  chrome.tabs.onActivated.addListener((info) => {
    scan(false, info.tabId);
  });
  chrome.tabs.onCreated.addListener(() => {
    scan();
  });
  chrome.tabs.onRemoved.addListener(() => {
    scan();
  });
  chrome.runtime.onStartup.addListener(() => {
    scan();
  });
  onSettingsChanged(() => {
    scan();
  });
  scan();
}
