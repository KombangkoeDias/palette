import { describe, expect, it } from 'vitest';
import { shouldCloseTab } from './autoCloseService';
import { normalizeAutoClose } from '../services/settings';

const settings = { ...normalizeAutoClose(undefined), enabled: true };
const tab = { id: 1, url: 'https://example.com', active: false, pinned: false } as chrome.tabs.Tab;

describe('inactive tab closure', () => {
  it('closes at the threshold, never before', () => {
    expect(shouldCloseTab(tab, 1000, 1800999, settings)).toBe(false);
    expect(shouldCloseTab(tab, 1000, 1801000, settings)).toBe(true);
  });
  it.each([
    ['hours', 3600000],
    ['days', 86400000],
  ] as const)('supports %s', (unit, duration) => {
    const config = { ...settings, unit, duration: 1 };
    expect(shouldCloseTab(tab, 0, duration - 1, config)).toBe(false);
    expect(shouldCloseTab(tab, 0, duration, config)).toBe(true);
  });
  it('protects active tabs and disabled cleanup', () => {
    expect(shouldCloseTab({ ...tab, active: true }, 0, 999999999, settings)).toBe(false);
    expect(shouldCloseTab(tab, 0, 999999999, { ...settings, enabled: false })).toBe(false);
  });
  it('protects pinned and audible tabs unless explicitly opted in', () => {
    expect(shouldCloseTab({ ...tab, pinned: true }, 0, 999999999, settings)).toBe(false);
    expect(shouldCloseTab({ ...tab, audible: true }, 0, 999999999, settings)).toBe(false);
    expect(
      shouldCloseTab({ ...tab, pinned: true, audible: true }, 0, 999999999, {
        ...settings,
        excludePinned: false,
        excludeAudible: false,
      }),
    ).toBe(true);
  });
  it('matches domain exclusions without matching unrelated suffixes', () => {
    const config = { ...settings, excludedDomains: ['example.com'] };
    expect(shouldCloseTab(tab, 0, 999999999, config)).toBe(false);
    expect(shouldCloseTab({ ...tab, url: 'https://docs.example.com' }, 0, 999999999, config)).toBe(
      false,
    );
    expect(shouldCloseTab({ ...tab, url: 'https://otherexample.com' }, 0, 999999999, config)).toBe(
      true,
    );
  });
  it.each(['chrome://settings', 'chrome-extension://abc/page', '', 'invalid'])(
    'protects %s',
    (url) => {
      expect(shouldCloseTab({ ...tab, url }, 0, 999999999, settings)).toBe(false);
    },
  );
  it('migrates missing settings and sanitizes stored values', () => {
    expect(normalizeAutoClose(undefined).enabled).toBe(false);
    expect(normalizeAutoClose({ duration: NaN, unit: 'invalid' }).duration).toBe(30);
    expect(normalizeAutoClose({ duration: -1 }).duration).toBe(30);
    expect(
      normalizeAutoClose({ excludedDomains: [' EXAMPLE.COM ', 42, ''] }).excludedDomains,
    ).toEqual(['example.com']);
  });
});
