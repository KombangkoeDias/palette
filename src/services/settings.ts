import type { AutoCloseSettings, Hotkey, Keymap, Settings } from '../types/settings';
import { KEY_ACTIONS } from '../types/settings';
import { urlIdentityWithoutQuery } from '../utils/url';

/**
 * Reads/writes Palette's user settings in `chrome.storage.sync`, and provides
 * helpers to match, validate, and format hotkeys.
 *
 * The toggle hotkey drives the content script's in-page interceptor; the keymap
 * drives in-palette navigation. Tab back/forward shortcuts are also intercepted
 * in-page. Manifest `chrome.commands` remain as fallbacks on restricted pages
 * and are rebindable at chrome://extensions/shortcuts.
 */

const STORAGE_KEY = 'palette:settings';

let cachedIsMac: boolean | undefined;
let cachedSettings: Settings | undefined;
let inflightSettings: Promise<Settings> | undefined;
let cacheListenerAttached = false;

function ensureSettingsCacheListener(): void {
  if (cacheListenerAttached) return;
  const runtimeChrome = (globalThis as { chrome?: typeof chrome }).chrome;
  if (!runtimeChrome?.storage) return;
  cacheListenerAttached = true;
  runtimeChrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'sync') return;
    const change = changes[STORAGE_KEY];
    if (change === undefined) return;
    cachedSettings = normalizeSettings(change.newValue);
  });
}

/** True on macOS, where modifier labels differ (Cmd/Option/Control). */
export function isMac(): boolean {
  if (cachedIsMac !== undefined) return cachedIsMac;
  const ua = navigator as Navigator & { userAgentData?: { platform?: string } };
  const platform = ua.userAgentData?.platform ?? navigator.userAgent;
  cachedIsMac = /mac/i.test(platform);
  return cachedIsMac;
}

function chord(key: string, overrides: Partial<Hotkey> = {}): Hotkey {
  return { ctrl: false, meta: false, alt: false, shift: false, key, ...overrides };
}

export function defaultHotkey(): Hotkey {
  // Cmd+J on macOS, Ctrl+J elsewhere. On normal web pages the content-script
  // interceptor catches this in the capture phase; on Windows/Linux this also
  // suppresses Chrome's "Downloads" (Ctrl+J) before it opens. (On restricted
  // pages like chrome:// where content scripts can't run, the browser default
  // still wins — an unavoidable Chrome limit.)
  return isMac() ? chord('j', { meta: true }) : chord('j', { ctrl: true });
}

export function defaultGroupHotkey(): Hotkey {
  return isMac()
    ? chord('j', { meta: true, shift: true })
    : chord('j', { ctrl: true, shift: true });
}

export function defaultBackHotkey(): Hotkey {
  return isMac() ? chord(',', { meta: true }) : chord(',', { ctrl: true });
}

export function defaultForwardHotkey(): Hotkey {
  return isMac() ? chord('.', { meta: true }) : chord('.', { ctrl: true });
}

/** Group-scoped MRU walk; handled in the content script (manifest command cap). */
export function defaultGroupBackHotkey(): Hotkey {
  return isMac()
    ? chord(',', { meta: true, shift: true })
    : chord(',', { ctrl: true, shift: true });
}

export function defaultGroupForwardHotkey(): Hotkey {
  return isMac()
    ? chord('.', { meta: true, shift: true })
    : chord('.', { ctrl: true, shift: true });
}

/** Adds the focused tab's URL to the duplicate-tab whitelist. */
export function defaultWhitelistHotkey(): Hotkey {
  return isMac() ? chord('o', { meta: true }) : chord('o', { ctrl: true });
}

export function defaultKeymap(): Keymap {
  return {
    navigateDown: chord('arrowdown'),
    navigateUp: chord('arrowup'),
    first: chord('home'),
    last: chord('end'),
    select: chord('enter'),
    selectAlt: chord('enter', { shift: true }),
    close: chord('escape'),
  };
}

export function defaultSettings(): Settings {
  return {
    autoClose: normalizeAutoClose(undefined),
    toggleHotkey: defaultHotkey(),
    toggleGroupHotkey: defaultGroupHotkey(),
    backHotkey: defaultBackHotkey(),
    forwardHotkey: defaultForwardHotkey(),
    groupBackHotkey: defaultGroupBackHotkey(),
    groupForwardHotkey: defaultGroupForwardHotkey(),
    keymap: defaultKeymap(),
    groupByDomain: true,
    duplicateUrlWhitelist: [],
    theme: 'dark',
  };
}

export async function getSettings(): Promise<Settings> {
  ensureSettingsCacheListener();
  if (cachedSettings !== undefined) return cachedSettings;
  if (inflightSettings !== undefined) return inflightSettings;

  inflightSettings = chrome.storage.sync
    .get(STORAGE_KEY)
    .then((stored) => {
      const normalized = normalizeSettings(stored[STORAGE_KEY]);
      cachedSettings = normalized;
      return normalized;
    })
    .finally(() => {
      inflightSettings = undefined;
    });

  return inflightSettings;
}

export async function setSettings(settings: Settings): Promise<void> {
  ensureSettingsCacheListener();
  cachedSettings = normalizeSettings(settings);
  await chrome.storage.sync.set({ [STORAGE_KEY]: settings });
}

/** Subscribes to settings changes from other contexts. Returns an unsubscribe. */
export function onSettingsChanged(callback: (settings: Settings) => void): () => void {
  const listener = (
    changes: Record<string, chrome.storage.StorageChange>,
    areaName: string,
  ): void => {
    if (areaName !== 'sync') return;
    const change = changes[STORAGE_KEY];
    if (change === undefined) return;
    const next: unknown = change.newValue;
    callback(normalizeSettings(next));
  };
  chrome.storage.onChanged.addListener(listener);
  return () => {
    chrome.storage.onChanged.removeListener(listener);
  };
}

/** Returns true when a keyboard event exactly matches the hotkey chord. */
export function matchesHotkey(event: KeyboardEvent, hotkey: Hotkey): boolean {
  return (
    event.ctrlKey === hotkey.ctrl &&
    event.metaKey === hotkey.meta &&
    event.altKey === hotkey.alt &&
    event.shiftKey === hotkey.shift &&
    event.key.toLowerCase() === hotkey.key
  );
}

/** Modifier keys held for a chord — captured when a HUD walk begins. */
export interface ChordModifiers {
  ctrl: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

export function modifiersFromEvent(event: KeyboardEvent): ChordModifiers {
  return {
    ctrl: event.ctrlKey,
    meta: event.metaKey,
    alt: event.altKey,
    shift: event.shiftKey,
  };
}

const MODIFIER_KEY_NAMES = new Set(['Control', 'Meta', 'Alt', 'Shift', 'OS']);

/** True when `event.key` is a modifier key (not comma/period/etc.). */
export function isModifierKey(key: string): boolean {
  return MODIFIER_KEY_NAMES.has(key);
}

/** True for modifier keydown/keyup, including `MetaLeft` codes Notion iframes may report. */
export function isModifierEvent(event: KeyboardEvent): boolean {
  if (isModifierKey(event.key)) return true;
  const base = event.code.replace(/Left$|Right$/, '');
  return isModifierKey(base);
}

export function modifiersFromHotkey(hotkey: Hotkey): ChordModifiers {
  return {
    ctrl: hotkey.ctrl,
    meta: hotkey.meta,
    alt: hotkey.alt,
    shift: hotkey.shift,
  };
}

/** True while every modifier from the walk's opening chord is still held. */
export function allWalkModifiersHeld(
  required: ChordModifiers,
  event: { getModifierState(key: string): boolean },
): boolean {
  if (required.ctrl && !event.getModifierState('Control')) return false;
  if (required.meta && !event.getModifierState('Meta')) return false;
  if (required.alt && !event.getModifierState('Alt')) return false;
  if (required.shift && !event.getModifierState('Shift')) return false;
  return true;
}

interface ValidateOptions {
  /** Require a Ctrl/Alt/Cmd modifier (used for the page-global toggle). */
  requireModifier?: boolean;
}

/**
 * Validates a chord.
 *
 * - The toggle must include a modifier (it's intercepted anywhere on the page).
 * - In-palette chords may use named keys (Arrow*, Enter, Escape, …) bare, but a
 *   printable single character needs a modifier so it can't clash with typing
 *   in the search box.
 */
export function isValidHotkey(hotkey: Hotkey, options: ValidateOptions = {}): boolean {
  if (hotkey.key.length === 0) return false;
  const hasModifier = hotkey.ctrl || hotkey.meta || hotkey.alt;
  if (options.requireModifier) return hasModifier;
  if (hotkey.key.length === 1) return hasModifier;
  return true;
}

const KEY_LABELS: Record<string, string> = {
  arrowup: '↑',
  arrowdown: '↓',
  arrowleft: '←',
  arrowright: '→',
  enter: '↵',
  escape: 'Esc',
  ' ': 'Space',
  home: 'Home',
  end: 'End',
  pageup: 'PgUp',
  pagedown: 'PgDn',
  tab: 'Tab',
  backspace: '⌫',
  delete: 'Del',
};

/** Human-readable chord, e.g. "Ctrl + Shift + P" (platform-aware labels). */
export function formatHotkey(hotkey: Hotkey): string {
  const mac = isMac();
  const parts: string[] = [];
  if (hotkey.ctrl) parts.push(mac ? 'Control' : 'Ctrl');
  if (hotkey.alt) parts.push(mac ? 'Option' : 'Alt');
  if (hotkey.shift) parts.push('Shift');
  if (hotkey.meta) parts.push(mac ? 'Cmd' : 'Win');
  parts.push(formatKey(hotkey.key));
  return parts.join(' + ');
}

function formatKey(key: string): string {
  const label = KEY_LABELS[key];
  if (label !== undefined) return label;
  if (key.length === 1) return key.toUpperCase();
  return key.charAt(0).toUpperCase() + key.slice(1);
}

function normalizeSettings(value: unknown): Settings {
  if (typeof value !== 'object' || value === null) return defaultSettings();
  const record = value as Record<string, unknown>;
  return {
    autoClose: normalizeAutoClose(record.autoClose),
    toggleHotkey: normalizeHotkey(record.toggleHotkey, defaultHotkey()),
    toggleGroupHotkey: normalizeHotkey(record.toggleGroupHotkey, defaultGroupHotkey()),
    backHotkey: normalizeHotkey(record.backHotkey, defaultBackHotkey()),
    forwardHotkey: normalizeHotkey(record.forwardHotkey, defaultForwardHotkey()),
    groupBackHotkey: normalizeHotkey(record.groupBackHotkey, defaultGroupBackHotkey()),
    groupForwardHotkey: normalizeHotkey(record.groupForwardHotkey, defaultGroupForwardHotkey()),
    keymap: normalizeKeymap(record.keymap),
    groupByDomain: record.groupByDomain !== false,
    duplicateUrlWhitelist: normalizeDuplicateUrlWhitelist(record.duplicateUrlWhitelist),
    theme: record.theme === 'light' ? 'light' : 'dark',
  };
}

/** Unique URL identities, query strings stripped. Invalid and new-tab URLs are dropped. */
export function normalizeDuplicateUrlWhitelist(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const identity = urlIdentityWithoutQuery(item);
    if (identity === undefined || seen.has(identity)) continue;
    seen.add(identity);
    result.push(identity);
  }
  return result;
}

export function parseDuplicateUrlWhitelistText(text: string): string[] {
  return normalizeDuplicateUrlWhitelist(text.split('\n'));
}

function normalizeKeymap(value: unknown): Keymap {
  const defaults = defaultKeymap();
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  const result = {} as Keymap;
  for (const action of KEY_ACTIONS) {
    result[action] = normalizeHotkey(record[action], defaults[action]);
  }
  return result;
}

function normalizeHotkey(value: unknown, fallback: Hotkey): Hotkey {
  if (typeof value !== 'object' || value === null) return fallback;
  const record = value as Record<string, unknown>;
  const key = typeof record.key === 'string' ? record.key.toLowerCase() : '';
  if (key === '') return fallback;
  return {
    ctrl: record.ctrl === true,
    meta: record.meta === true,
    alt: record.alt === true,
    shift: record.shift === true,
    key,
  };
}

export function normalizeAutoClose(value: unknown): AutoCloseSettings {
  const record =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
  return {
    enabled: record.enabled === true,
    duration:
      typeof record.duration === 'number' &&
      Number.isFinite(record.duration) &&
      record.duration >= 1 &&
      record.duration <= 365000
        ? record.duration
        : 30,
    unit: record.unit === 'hours' || record.unit === 'days' ? record.unit : 'minutes',
    excludePinned: record.excludePinned !== false,
    excludeAudible: record.excludeAudible !== false,
    excludedDomains: Array.isArray(record.excludedDomains)
      ? record.excludedDomains
          .filter((domain): domain is string => typeof domain === 'string')
          .map((domain) => domain.trim().toLowerCase())
          .filter(Boolean)
      : [],
  };
}
