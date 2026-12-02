import { isBackgroundPush, SNAPSHOT_PORT_NAME } from '../types/messages';
import type {
  BackgroundPush,
  PaletteSnapshot,
  RpcRequest,
  RpcResponseFor,
} from '../types/messages';

/**
 * Typed messaging helpers used by the UI (content script) to talk to the
 * background worker. This is the single place the UI touches `chrome.runtime`.
 */

const RECONNECT_DELAY_MS = 250;

/** Sends a typed RPC request and resolves with its typed response. */
export async function sendRpc<T extends RpcRequest>(
  request: T,
): Promise<RpcResponseFor<T['type']>> {
  const response: unknown = await chrome.runtime.sendMessage(request);
  return response as RpcResponseFor<T['type']>;
}

/**
 * Subscribes to live snapshot pushes while a `<Palette>` overlay is mounted.
 * Uses a dedicated `chrome.runtime.Port` so the background service worker does
 * zero broadcast work when no palette is open.
 */
export function subscribeSnapshot(onSnapshot: (snapshot: PaletteSnapshot) => void): () => void {
  let disposed = false;
  let port: chrome.runtime.Port | undefined;
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined;

  const connect = (): void => {
    if (disposed) return;
    try {
      const nextPort = chrome.runtime.connect({ name: SNAPSHOT_PORT_NAME });
      port = nextPort;
      nextPort.onMessage.addListener((message: unknown) => {
        if (isBackgroundPush(message) && message.type === 'SNAPSHOT_CHANGED') {
          onSnapshot(message.snapshot);
        }
      });
      nextPort.onDisconnect.addListener(() => {
        // Consume lastError if the worker suspended or extension reloaded.
        void chrome.runtime.lastError;
        if (port === nextPort) port = undefined;
        if (disposed) return;
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined;
          connect();
        }, RECONNECT_DELAY_MS);
      });
    } catch {
      // Extension context invalidated (e.g. after an extension reload) — stop.
    }
  };

  connect();

  return () => {
    disposed = true;
    if (reconnectTimer !== undefined) clearTimeout(reconnectTimer);
    try {
      port?.disconnect();
    } catch {
      // Already disconnected.
    }
  };
}

/**
 * Subscribes to one-way pushes from the background worker.
 * Returns an unsubscribe function.
 */
export function onBackgroundPush(handler: (push: BackgroundPush) => void): () => void {
  const listener = (message: unknown): void => {
    if (isBackgroundPush(message)) handler(message);
  };
  chrome.runtime.onMessage.addListener(listener);
  return () => {
    chrome.runtime.onMessage.removeListener(listener);
  };
}
