import { describe, expect, it } from 'vitest';
import { classifyUrlChange } from './mruUpdate';

describe('classifyUrlChange', () => {
  it('ignores non-http(s) URLs', () => {
    expect(
      classifyUrlChange({
        trackable: false,
        hudActivation: false,
        hasPendingActivation: true,
        isGenuineActiveTab: true,
      }),
    ).toBe('ignore');
  });

  it('updates HUD pending URL during a fly-by, without recording MRU', () => {
    expect(
      classifyUrlChange({
        trackable: true,
        hudActivation: true,
        hasPendingActivation: true,
        isGenuineActiveTab: false,
      }),
    ).toBe('update-hud-pending');
  });

  it('records a pending activation once the URL arrives', () => {
    expect(
      classifyUrlChange({
        trackable: true,
        hudActivation: false,
        hasPendingActivation: true,
        isGenuineActiveTab: true,
      }),
    ).toBe('record-pending');
  });

  it('records SPA URL rewrites on the focused tab (Notion/Grafana)', () => {
    expect(
      classifyUrlChange({
        trackable: true,
        hudActivation: false,
        hasPendingActivation: false,
        isGenuineActiveTab: true,
      }),
    ).toBe('record-genuine');
  });

  it('ignores background tab URL changes', () => {
    expect(
      classifyUrlChange({
        trackable: true,
        hudActivation: false,
        hasPendingActivation: false,
        isGenuineActiveTab: false,
      }),
    ).toBe('ignore');
  });
});
