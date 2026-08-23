/**
 * Creates an isolated mount point for the palette UI.
 *
 * The overlay lives inside a Shadow DOM so the host page's CSS can never bleed
 * in (and ours never leaks out). The host uses the Popover API (`popover=manual`)
 * so open overlays sit in the browser top layer — above page z-index wars —
 * rather than relying on a high `z-index` alone.
 */

import { PALETTE_HOST_ID } from '../content/constants';

export interface PaletteMount {
  shadowRoot: ShadowRoot;
  /** The element React renders into. */
  container: HTMLElement;
}

export function createShadowMount(css: string): PaletteMount {
  // Clean up a prior mount, e.g. after a dev hot-reload of the content script.
  document.getElementById(PALETTE_HOST_ID)?.remove();

  const host = document.createElement('div');
  host.id = PALETTE_HOST_ID;
  isolateHostFromPage(host);

  const shadowRoot = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = css;
  shadowRoot.appendChild(style);

  const container = document.createElement('div');
  container.className = 'palette-mount';
  shadowRoot.appendChild(container);

  document.documentElement.appendChild(host);

  return { shadowRoot, container };
}

const FONT_STACK =
  "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/**
 * The shadow host is a light-DOM node, so page CSS can still target it. Inline
 * `!important` resets keep inherited typography and UA popover chrome from
 * leaking into the HUD and palette.
 *
 * Avoid `all: initial` — it forces `display` and fights the Popover API's
 * show/hide (`display: none` ↔ top layer).
 */
function isolateHostFromPage(host: HTMLElement): void {
  // Top-layer placement when shown; we control open/close (no light-dismiss).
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
 * top layer (always above page content). Falls back to re-appending as the last
 * documentElement child so DOM order still wins z-index ties.
 */
export function setOverlayVisible(visible: boolean): void {
  const host = document.getElementById(PALETTE_HOST_ID);
  if (!(host instanceof HTMLElement)) return;

  if (typeof host.showPopover === 'function' && typeof host.hidePopover === 'function') {
    try {
      const open = host.matches(':popover-open');
      if (visible && !open) host.showPopover();
      else if (!visible && open) host.hidePopover();
      return;
    } catch {
      // InvalidStateError / unsupported state — fall through.
    }
  }

  if (visible) {
    document.documentElement.appendChild(host);
  }
}
