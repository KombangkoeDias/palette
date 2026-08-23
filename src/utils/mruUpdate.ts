/**
 * Decides how a tab URL change should affect MRU.
 *
 * Notion/Grafana rewrite the URL after activation; those updates must still
 * record while the tab is the genuine (non-HUD) active tab.
 */
export function classifyUrlChange(input: {
  trackable: boolean;
  hudActivation: boolean;
  hasPendingActivation: boolean;
  isGenuineActiveTab: boolean;
}): 'ignore' | 'update-hud-pending' | 'record-pending' | 'record-genuine' {
  if (!input.trackable) return 'ignore';
  if (input.hudActivation) return 'update-hud-pending';
  if (input.hasPendingActivation) return 'record-pending';
  if (input.isGenuineActiveTab) return 'record-genuine';
  return 'ignore';
}
