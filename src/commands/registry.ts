import type { CommandProvider, PaletteItem, ProviderContext } from './types';
import { createTabProvider } from './providers/tabProvider';

/**
 * The command registry aggregates every {@link CommandProvider}.
 *
 * Adding a future command (bookmarks, history, "close tab", AI, ...) is a
 * one-line change here plus a new provider file — the UI, hooks, and messaging
 * layers stay untouched.
 */
const providers: readonly CommandProvider[] = [createTabProvider()];

/**
 * Runs the query through every provider and returns a single, globally ranked
 * list. Providers return their own results best-first; we then merge by score
 * so results from multiple sources interleave sensibly.
 */
export function searchCommands(
  query: string,
  context: ProviderContext,
): PaletteItem[] | Promise<PaletteItem[]> {
  // A single provider is already sorted. Keep synchronous results synchronous
  // so React can render the list in the same commit as the snapshot.
  const grouped = providers.map((provider) => provider.getItems(query, context));
  if (grouped.length === 1 && grouped[0]) return grouped[0];
  if (grouped.every((group): group is PaletteItem[] => Array.isArray(group))) {
    return mergeResults(grouped);
  }
  return Promise.all(grouped.map((group) => Promise.resolve(group))).then(mergeResults);
}

function mergeResults(grouped: PaletteItem[][]): PaletteItem[] {
  const items = grouped.flat();

  // Stable sort by score; items without a score sink to the bottom.
  items.sort(
    (a, b) => (a.score ?? Number.POSITIVE_INFINITY) - (b.score ?? Number.POSITIVE_INFINITY),
  );

  return items;
}
