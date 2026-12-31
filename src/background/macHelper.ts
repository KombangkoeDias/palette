import { MAC_NATIVE_HOST } from '../constants/mac';
import {
  parseMacSlotCount,
  parseMacSlotSide,
  type ChromeWindowBounds,
  type MacDisplaySlots,
  type MacHelperStatus,
  type MacSlot,
  type MacSlotCount,
} from '../types/mac';
import { regroupWindowByDomain } from './groupingService';

const RECONNECT_DELAY_MS = 1500;
const BOUNDS_TOLERANCE = 24;

let port: chrome.runtime.Port | undefined;
let reconnectTimer: ReturnType<typeof setTimeout> | undefined;
const DISCONNECTED_STATUS: MacHelperStatus = {
  connected: false,
  trusted: false,
  slots: [],
  displays: [],
};

let lastStatus: MacHelperStatus = DISCONNECTED_STATUS;
let statusWaiters: ((status: MacHelperStatus) => void)[] = [];

interface NativeMessage {
  type?: unknown;
  connected?: unknown;
  trusted?: unknown;
  slots?: unknown;
  displays?: unknown;
  bundleId?: unknown;
  source?: unknown;
  target?: unknown;
}

/** Connects to the local Palette Mac helper and keeps the port alive. */
export function registerMacHelper(): void {
  connect();
  void chrome.alarms.create('palette-mac-helper', { periodInMinutes: 0.5 });
  chrome.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === 'palette-mac-helper' && port === undefined) connect();
  });
}

export async function getMacHelperStatus(): Promise<MacHelperStatus> {
  if (port === undefined) connect();
  if (port === undefined) return DISCONNECTED_STATUS;

  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      statusWaiters = statusWaiters.filter((waiter) => waiter !== onStatus);
      resolve(lastStatus.connected ? lastStatus : DISCONNECTED_STATUS);
    }, 800);

    const onStatus = (status: MacHelperStatus): void => {
      clearTimeout(timer);
      resolve(status);
    };
    statusWaiters.push(onStatus);
    try {
      port?.postMessage({ type: 'getStatus' });
    } catch {
      clearTimeout(timer);
      resolve(DISCONNECTED_STATUS);
    }
  });
}

export async function setMacDisplaySlots(
  displayId: string,
  slotCount: MacSlotCount,
): Promise<MacHelperStatus> {
  if (port === undefined) connect();
  if (port === undefined) return DISCONNECTED_STATUS;

  return await new Promise((resolve) => {
    const timer = setTimeout(() => {
      statusWaiters = statusWaiters.filter((waiter) => waiter !== onStatus);
      resolve(lastStatus.connected ? lastStatus : DISCONNECTED_STATUS);
    }, 800);

    const onStatus = (status: MacHelperStatus): void => {
      clearTimeout(timer);
      resolve(status);
    };
    statusWaiters.push(onStatus);
    try {
      port?.postMessage({ type: 'setDisplaySlots', displayId, slotCount });
    } catch {
      clearTimeout(timer);
      resolve(DISCONNECTED_STATUS);
    }
  });
}

function connect(): void {
  if (port !== undefined) return;
  try {
    const next = chrome.runtime.connectNative(MAC_NATIVE_HOST);
    port = next;
    next.onMessage.addListener((message: unknown) => {
      void handleNativeMessage(message);
    });
    next.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (port === next) port = undefined;
      lastStatus = DISCONNECTED_STATUS;
      scheduleReconnect();
    });
    next.postMessage({ type: 'hello' });
  } catch {
    port = undefined;
    scheduleReconnect();
  }
}

function scheduleReconnect(): void {
  if (reconnectTimer !== undefined) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = undefined;
    connect();
  }, RECONNECT_DELAY_MS);
}

async function handleNativeMessage(message: unknown): Promise<void> {
  if (!isNativeMessage(message)) return;
  if (message.type === 'status') {
    lastStatus = parseStatus(message);
    lastStatus = {
      ...lastStatus,
      displays: lastStatus.displays,
      slots: lastStatus.slots,
    };
    const waiters = statusWaiters;
    statusWaiters = [];
    for (const waiter of waiters) waiter(lastStatus);
    return;
  }
  if (message.type === 'mergeChrome') {
    const source = parseBounds(message.source);
    const target = parseBounds(message.target);
    if (source !== undefined && target !== undefined) {
      try {
        await mergeChromeWindowsByBounds(source, target);
      } catch (error: unknown) {
        console.error('[Palette] browser slot merge failed', error);
      }
    }
    try {
      port?.postMessage({ type: 'chromeMerged' });
    } catch {
      // Helper disconnected mid-merge.
    }
    return;
  }
  if (message.type === 'moveChromeGroup') {
    const source = parseBounds(message.source);
    const target = parseBounds(message.target);
    let reply: { placeSource?: boolean; bounds?: ChromeWindowBounds } = {};
    if (source !== undefined) {
      try {
        reply = await moveCurrentGroupToSlot(source, target);
      } catch (error: unknown) {
        console.error('[Palette] browser group slot move failed', error);
      }
    }
    try {
      port?.postMessage({ type: 'chromeGroupMoved', ...reply });
    } catch {
      // Helper disconnected mid-move.
    }
  }
}

function parseStatus(message: NativeMessage): MacHelperStatus {
  return {
    connected: message.connected === true,
    trusted: message.trusted === true,
    slots: parseSlots(message.slots),
    displays: parseDisplays(message.displays),
  };
}

function parseDisplays(value: unknown): MacDisplaySlots[] {
  if (!Array.isArray(value)) return [];
  const displays: MacDisplaySlots[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const display = entry as Record<string, unknown>;
    if (typeof display.id !== 'string' || typeof display.name !== 'string') continue;
    displays.push({
      id: display.id,
      name: display.name,
      slotCount: parseMacSlotCount(display.slotCount),
    });
  }
  return displays;
}

function parseSlots(value: unknown): MacSlot[] {
  if (!Array.isArray(value)) return [];
  const slots: MacSlot[] = [];
  for (const entry of value) {
    if (typeof entry !== 'object' || entry === null) continue;
    const slot = entry as Record<string, unknown>;
    if (typeof slot.number !== 'number' || typeof slot.label !== 'string') continue;
    slots.push({
      number: slot.number,
      desktop: typeof slot.desktop === 'number' ? slot.desktop : 0,
      displayId: typeof slot.displayId === 'string' ? slot.displayId : '',
      displayName: typeof slot.displayName === 'string' ? slot.displayName : '',
      side: parseMacSlotSide(slot.side),
      spaceId: typeof slot.spaceId === 'string' ? slot.spaceId : '',
      label: slot.label,
    });
  }
  return slots;
}

function parseBounds(value: unknown): ChromeWindowBounds | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const bounds = value as Record<string, unknown>;
  const left = asNumber(bounds.left);
  const top = asNumber(bounds.top);
  const width = asNumber(bounds.width);
  const height = asNumber(bounds.height);
  if (left === undefined || top === undefined || width === undefined || height === undefined) {
    return undefined;
  }
  return { left, top, width, height };
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

async function mergeChromeWindowsByBounds(
  sourceBounds: ChromeWindowBounds,
  targetBounds: ChromeWindowBounds,
): Promise<void> {
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const source = matchWindow(windows, sourceBounds) ?? fallbackWindow(windows, sourceBounds);
  const target = matchWindow(windows, targetBounds) ?? fallbackWindow(windows, targetBounds);
  if (source?.id === undefined || target?.id === undefined || source.id === target.id) return;
  if (source.incognito !== target.incognito) return;

  await moveWindowContents(source.id, target.id);
  await regroupWindowByDomain(target.id);
  await chrome.windows.update(target.id, { focused: true });
}

function matchWindow(
  windows: chrome.windows.Window[],
  bounds: ChromeWindowBounds,
): chrome.windows.Window | undefined {
  let best: { window: chrome.windows.Window; delta: number } | undefined;
  for (const win of windows) {
    if (win.left === undefined || win.top === undefined) continue;
    const delta = boundsDelta(win, bounds);
    if (delta > BOUNDS_TOLERANCE * 4) continue;
    if (best === undefined || delta < best.delta) best = { window: win, delta };
  }
  return best?.window;
}

function fallbackWindow(
  windows: chrome.windows.Window[],
  bounds: ChromeWindowBounds,
): chrome.windows.Window | undefined {
  let best: { window: chrome.windows.Window; delta: number } | undefined;
  for (const win of windows) {
    if (win.left === undefined || win.top === undefined) continue;
    const delta = boundsDelta(win, bounds);
    if (best === undefined || delta < best.delta) best = { window: win, delta };
  }
  return best?.window;
}

function boundsDelta(win: chrome.windows.Window, bounds: ChromeWindowBounds): number {
  return (
    Math.abs((win.left ?? 0) - bounds.left) +
    Math.abs((win.top ?? 0) - bounds.top) +
    Math.abs((win.width ?? 0) - bounds.width) +
    Math.abs((win.height ?? 0) - bounds.height)
  );
}

/** Moves the active tab's group from `sourceBounds` onto a slot window. */
export async function moveCurrentGroupToSlot(
  sourceBounds: ChromeWindowBounds,
  targetBounds?: ChromeWindowBounds,
): Promise<{ placeSource?: boolean; bounds?: ChromeWindowBounds }> {
  const windows = await chrome.windows.getAll({ windowTypes: ['normal'] });
  const source = matchWindow(windows, sourceBounds) ?? fallbackWindow(windows, sourceBounds);
  if (source?.id === undefined) return {};

  const [active] = await chrome.tabs.query({ active: true, windowId: source.id });
  if (active?.id === undefined) return {};

  if (targetBounds !== undefined) {
    const target = matchWindow(windows, targetBounds) ?? fallbackWindow(windows, targetBounds);
    if (target?.id === undefined || target.id === source.id) return {};
    if (source.incognito !== target.incognito) return {};
    await moveActiveGroup(active, target.id);
    await regroupWindowByDomain(target.id);
    await chrome.windows.update(target.id, { focused: true });
    return {};
  }

  const allTabs = await chrome.tabs.query({ windowId: source.id });
  const groupId = active.groupId;
  const groupTabIds = new Set(
    (groupId !== -1 ? allTabs.filter((tab) => tab.groupId === groupId) : [active]).flatMap((tab) =>
      tab.id !== undefined ? [tab.id] : [],
    ),
  );
  const onlyThisGroup = allTabs.every((tab) => tab.id !== undefined && groupTabIds.has(tab.id));
  if (onlyThisGroup) return { placeSource: true };

  const created = await chrome.windows.create({
    focused: true,
    incognito: source.incognito,
  });
  if (created?.id === undefined) return {};
  const leftoverIds = (created.tabs ?? []).flatMap((tab) => (tab.id !== undefined ? [tab.id] : []));
  await moveActiveGroup(active, created.id);
  const remainingIds = new Set(
    (await chrome.tabs.query({ windowId: created.id })).flatMap((tab) =>
      tab.id !== undefined ? [tab.id] : [],
    ),
  );
  const leftovers = leftoverIds.filter((id) => remainingIds.has(id));
  if (leftovers.length > 0) await chrome.tabs.remove(leftovers);
  await regroupWindowByDomain(created.id);

  const refreshed = await chrome.windows.get(created.id);
  if (
    refreshed.left === undefined ||
    refreshed.top === undefined ||
    refreshed.width === undefined ||
    refreshed.height === undefined
  ) {
    return {};
  }
  return {
    bounds: {
      left: refreshed.left,
      top: refreshed.top,
      width: refreshed.width,
      height: refreshed.height,
    },
  };
}

async function moveActiveGroup(tab: chrome.tabs.Tab, windowId: number): Promise<void> {
  if (tab.id === undefined) return;
  if (tab.groupId !== -1) {
    await chrome.tabGroups.move(tab.groupId, { windowId, index: -1 });
    await chrome.tabs.update(tab.id, { active: true });
    return;
  }
  await chrome.tabs.move(tab.id, { windowId, index: -1 });
  if (tab.pinned) await chrome.tabs.update(tab.id, { pinned: true });
  await chrome.tabs.update(tab.id, { active: true });
}

async function moveWindowContents(sourceWindowId: number, targetWindowId: number): Promise<void> {
  const tabs = await chrome.tabs.query({ windowId: sourceWindowId });
  const groupIds = [
    ...new Set(tabs.flatMap((tab) => (tab.groupId !== -1 ? [tab.groupId] : []))),
  ];
  for (const groupId of groupIds) {
    await chrome.tabGroups.move(groupId, { windowId: targetWindowId, index: -1 });
  }

  const remaining = await chrome.tabs.query({ windowId: sourceWindowId });
  const pinnedIds = remaining.flatMap((tab) => (tab.pinned && tab.id !== undefined ? [tab.id] : []));
  const unpinnedIds = remaining.flatMap((tab) =>
    !tab.pinned && tab.groupId === -1 && tab.id !== undefined ? [tab.id] : [],
  );

  if (pinnedIds.length > 0) {
    await chrome.tabs.move(pinnedIds, { windowId: targetWindowId, index: -1 });
    for (const tabId of pinnedIds) {
      await chrome.tabs.update(tabId, { pinned: true });
    }
  }
  if (unpinnedIds.length > 0) {
    await chrome.tabs.move(unpinnedIds, { windowId: targetWindowId, index: -1 });
  }
}

function isNativeMessage(value: unknown): value is NativeMessage {
  return typeof value === 'object' && value !== null;
}
