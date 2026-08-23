/**
 * Detects HUD walk modifier release from every frame (including iframes).
 *
 * Notion dashboards keep focus in nested about:blank editors that swallow Meta
 * keyup. This script injects at document_start into all frames (including
 * about:blank) and listens for modifier keyup there.
 *
 * Pointer fallback runs only in the top frame. Nested Notion iframes often
 * synthesize pointer events with Meta=false, which would instantly dismiss the
 * HUD and look like it "never opened".
 */
import {
  allWalkModifiersHeld,
  isModifierEvent,
  type ChordModifiers,
} from '../services/settings';
import { HUD_DISMISS_MESSAGE, HUD_WALK_SESSION_KEY } from '../constants/hudWalk';

const SESSION_KEY = HUD_WALK_SESSION_KEY;
const POINTER_EVENTS = ['pointermove', 'pointerdown'] as const;

interface HudWalkSession {
  active: boolean;
  tabId: number;
  modifiers: ChordModifiers;
  shown: boolean;
}

let session: HudWalkSession | null = null;
let commitInFlight = false;

function readSession(raw: unknown): HudWalkSession | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const record = raw as Record<string, unknown>;
  if (record.active !== true) return null;
  if (typeof record.tabId !== 'number') return null;
  const modifiers = record.modifiers;
  if (typeof modifiers !== 'object' || modifiers === null) return null;
  const mod = modifiers as Record<string, unknown>;
  return {
    active: true,
    tabId: record.tabId,
    shown: record.shown === true,
    modifiers: {
      ctrl: mod.ctrl === true,
      meta: mod.meta === true,
      alt: mod.alt === true,
      shift: mod.shift === true,
    },
  };
}

void chrome.storage.session.get(SESSION_KEY).then((stored) => {
  session = readSession(stored[SESSION_KEY]);
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'session' || changes[SESSION_KEY] === undefined) return;
  session = readSession(changes[SESSION_KEY].newValue);
  if (session === null) commitInFlight = false;
});

function isTopFrame(): boolean {
  try {
    return window.top === window;
  } catch {
    return false;
  }
}

function broadcastHudDismiss(): void {
  const message = { type: HUD_DISMISS_MESSAGE };
  window.postMessage(message, '*');
  try {
    window.top?.postMessage(message, '*');
  } catch {
    // Cross-origin access to window.top can throw; postMessage above still ran.
  }
}

function requestHudCommit(): void {
  if (commitInFlight) return;
  commitInFlight = true;
  broadcastHudDismiss();
  void chrome.runtime.sendMessage({ type: 'COMMIT_HUD_WALK' }).finally(() => {
    window.setTimeout(() => {
      commitInFlight = false;
    }, 200);
  });
}

function considerCommit(event: { getModifierState(key: string): boolean }): void {
  if (session === null || !session.shown) return;
  if (allWalkModifiersHeld(session.modifiers, event)) return;
  requestHudCommit();
}

function onKey(event: KeyboardEvent): void {
  if (!isModifierEvent(event)) return;
  considerCommit(event);
}

const capture: AddEventListenerOptions = { capture: true };
window.addEventListener('keydown', onKey, capture);
window.addEventListener('keyup', onKey, capture);
document.addEventListener('keydown', onKey, capture);
document.addEventListener('keyup', onKey, capture);

if (isTopFrame()) {
  const capturePassive: AddEventListenerOptions = { capture: true, passive: true };
  for (const type of POINTER_EVENTS) {
    window.addEventListener(type, considerCommit, capturePassive);
  }
}
