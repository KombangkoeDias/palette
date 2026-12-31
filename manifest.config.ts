import { defineManifest } from '@crxjs/vite-plugin';
import pkg from './package.json' with { type: 'json' };
import { OMNIBOX_KEYWORD } from './src/constants/omnibox';

/**
 * Manifest V3 definition for Palette.
 *
 * Permissions are intentionally minimal:
 * - `tabs`      : read tab metadata (title, url, favIconUrl) and activate tabs.
 * - `tabGroups` : create and manage native Chrome tab groups for domain grouping.
 * - `storage`   : persist the Most-Recently-Used (MRU) tab history.
 *
 * Window focusing uses `chrome.windows.update`, which does not require an extra
 * permission. No host permissions are requested beyond the content-script match
 * needed to render the palette overlay on the active page.
 */
export default defineManifest({
  manifest_version: 3,
  name: 'Palette',
  // Pins the unpacked extension ID so the local Mac helper can allowlist it.
  key: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAt/6Hbbd7V91KCzxdaXRaZFUGt2VbQs4cnWoyxByGYZ0JZcSYCjv9/cJQau3FB5K/vRBCP7Hmt7cQZLyo70jRl/5vaar6pSl4AFuwBHVT6Uai6PVa39Q5o3V972MfmgFkJAdUR+MV5d6oxRxywZqyxqmE10IVamGAu17DsJlDWOGqUM4oemrv5MXoY8TXNYh6G0Lt+h4zXu2reZ75BrLo7lBwpTr/A44vs5J5t27ZD3w7sIf+qKRROQuYCCaDNLBSy8vzVCbrHg6U4XY4LquKDbO97rSgXi5lMzF9UAJ9fIp4lpfdw0Koj+7YFdLyvWGVjiPz8i3W2S+oss87JJ/UawIDAQAB',
  version: pkg.version,
  description: pkg.description,
  icons: {
    16: 'public/icons/16.png',
    32: 'public/icons/32.png',
    48: 'public/icons/48.png',
    128: 'public/icons/128.png',
  },
  permissions: ['tabs', 'tabGroups', 'storage', 'alarms', 'nativeMessaging', 'system.display'],
  background: {
    service_worker: 'src/background/index.ts',
    type: 'module',
  },
  action: {
    default_title: 'Palette settings',
  },
  options_ui: {
    page: 'src/options/index.html',
    open_in_tab: true,
  },
  chrome_url_overrides: {
    newtab: 'src/newtab/index.html',
  },
  omnibox: {
    keyword: OMNIBOX_KEYWORD,
  },
  content_scripts: [
    {
      matches: ['<all_urls>'],
      js: ['src/content/keyboardShield.ts'],
      run_at: 'document_start',
      all_frames: false,
    },
    {
      matches: ['<all_urls>'],
      js: ['src/content/hudKeyboard.ts'],
      run_at: 'document_start',
      all_frames: true,
      // Notion dashboards keep focus in dynamically created about:blank editors.
      // Without this, Cmd keyup never reaches a Palette listener on those pages.
      match_about_blank: true,
    },
    {
      matches: ['<all_urls>'],
      js: ['src/content/index.tsx'],
      run_at: 'document_idle',
      all_frames: false,
    },
  ],
  commands: {
    // Chrome MV3 allows at most four manifest commands. Group-scoped back/forward
    // (Cmd/Ctrl+Shift+,/.) are intercepted by the content script instead.
    'toggle-palette': {
      suggested_key: {
        // Ctrl+J collides with Chrome's Downloads on Win/Linux; the
        // content-script interceptor opens the palette on normal pages anyway.
        // Rebindable at chrome://extensions/shortcuts.
        default: 'Ctrl+J',
        mac: 'Command+J',
      },
      description: 'Open or close the Palette command bar',
    },
    'toggle-palette-group': {
      suggested_key: {
        default: 'Ctrl+Shift+J',
        mac: 'Command+Shift+J',
      },
      description: 'Open Palette scoped to the current tab group',
    },
    'previous-tab': {
      suggested_key: {
        // Cmd+, / Ctrl+,. On macOS Chrome reserves Cmd+, for Settings, so this
        // may register unbound — rebind at chrome://extensions/shortcuts.
        default: 'Ctrl+Comma',
        mac: 'Command+Comma',
      },
      description: 'Go back to the previously used tab',
    },
    'next-tab': {
      suggested_key: {
        // Cmd+. / Ctrl+.
        default: 'Ctrl+Period',
        mac: 'Command+Period',
      },
      description: 'Go forward to the next tab in history',
    },
  },
});
