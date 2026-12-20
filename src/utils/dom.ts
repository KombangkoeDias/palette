/**
 * Creates an isolated mount point for the palette UI.
 *
 * The overlay lives inside a Shadow DOM so the host page's CSS can never bleed
 * in (and ours never leaks out). The host uses the Popover API (`popover=manual`)
 * so open overlays sit in the browser top layer — above page z-index wars —
 * rather than relying on a high `z-index` alone.
 */

import { PALETTE_HOST_ID } from '../content/constants';
import paletteCss from '../styles/palette.css?inline';

export interface PaletteMount {
  shadowRoot: ShadowRoot;
  /** The element React renders into. */
  container: HTMLElement;
}

let mountedHost: HTMLElement | undefined;

export function createShadowMount(): PaletteMount {
  // Clean up a prior mount, e.g. after a dev hot-reload of the content script.
  document.getElementById(PALETTE_HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = PALETTE_HOST_ID;
  isolateHostFromPage(host);

  const shadowRoot = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = paletteCss;
  shadowRoot.appendChild(style);

  const container = document.createElement('div');
  container.className = 'palette-mount';
  shadowRoot.appendChild(container);

  document.documentElement.appendChild(host);
  mountedHost = host;

  return { shadowRoot, container };
}

/**
 * Re-attach the overlay if the page removed it (Notion SPA navigations).
 * Do not do this from a MutationObserver — re-inserting a popover while it is
 * in the top layer closes it and fights the host page.
 */
export function ensureOverlayHost(): void {
  if (mountedHost === undefined) return;
  if (mountedHost.isConnected) return;
  document.documentElement.appendChild(mountedHost);
}

const FONT_STACK =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

function isolateHostFromPage(host: HTMLElement): void {
  host.setAttribute('popover', 'manual');

  host.style.setProperty('position', 'fixed', 'important');
  host.style.setProperty('inset', '0', 'important');
  host.style.setProperty('width', '100%', 'important');
  host.style.setProperty('height', '100%', 'important');
  host.style.setProperty('max-width', 'none', 'important');
  host.style.setProperty('max-height', 'none', 'important');
  host.style.setProperty('margin', '0', 'important');
  host.style.setProperty('padding', '0', 'important');
  host.style.setProperty('border', 'none', 'important');
  host.style.setProperty('background', 'transparent', 'important');
  host.style.setProperty('overflow', 'visible', 'important');
  host.style.setProperty('color-scheme', 'normal', 'important');
  host.style.setProperty('z-index', '2147483647', 'important');
  host.style.setProperty('pointer-events', 'none', 'important');
  host.style.setProperty('font-family', FONT_STACK, 'important');
  host.style.setProperty('font-size', '16px', 'important');
  host.style.setProperty('line-height', '1.4', 'important');
  host.style.setProperty('color', '#e6e6ef', 'important');
  host.style.setProperty('box-sizing', 'border-box', 'important');
}

/**
 * Shows or hides the palette host. When Popover is available the host joins the
 * top layer. If that fails (page removed the node, invalid popover state), fall
 * back to a normal fixed overlay.
 */
export function setOverlayVisible(visible: boolean): void {
  ensureOverlayHost();
  const host = mountedHost ?? document.getElementById(PALETTE_HOST_ID);
  if (!(host instanceof HTMLElement)) return;

  if (visible) {
    if (typeof host.showPopover === 'function') {
      try {
        if (!host.matches(':popover-open')) host.showPopover();
        return;
      } catch {
        host.removeAttribute('popover');
      }
    }
    document.documentElement.appendChild(host);
    return;
  }

  if (typeof host.hidePopover === 'function') {
    try {
      if (host.matches(':popover-open')) host.hidePopover();
    } catch {
      // Already closed or not a popover.
    }
  }
}
