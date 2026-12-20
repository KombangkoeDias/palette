import { useEffect, useMemo, useState } from 'react';
import type { PaletteItem, ProviderContext } from '../commands/types';
import type { PaletteSnapshot } from '../types/messages';
import type { PaletteScope } from '../types/settings';
import { searchCommands } from '../commands/registry';

interface SearchOptions {
  scope: PaletteScope;
  filterGroupId?: number | undefined;
}

/**
 * Runs a query through the command registry and returns ranked items.
 *
 * The provider context is memoized on the snapshot so the underlying Fuse index
 * (cached inside the tab provider) is only rebuilt when tabs actually change,
 * not on every keystroke. Searches are guarded against out-of-order resolution.
 */
export function useSearch(
  query: string,
  snapshot: PaletteSnapshot | undefined,
  options: SearchOptions,
): PaletteItem[] | undefined {
  const context = useMemo<ProviderContext | undefined>(() => {
    if (!snapshot) return undefined;
    // Hide the palette's own tab — switching to the tab you're already on is a
    // no-op and just clutters the list.
    let tabs =
      snapshot.currentTabId === undefined
        ? snapshot.tabs
        : snapshot.tabs.filter((tab) => tab.id !== snapshot.currentTabId);

    if (options.scope === 'group') {
      let groupId = options.filterGroupId;
      if (groupId === undefined && snapshot.currentTabId !== undefined) {
        const current = snapshot.tabs.find((tab) => tab.id === snapshot.currentTabId);
        groupId = current?.groupId;
      }
      if (groupId !== undefined) {
        tabs = tabs.filter((tab) => tab.groupId === groupId);
      }
    }

    return { tabs, mru: snapshot.mru };
  }, [snapshot, options.scope, options.filterGroupId]);

  const result = useMemo(() => {
    if (!context) return undefined;
    try {
      const items = searchCommands(query, context);
      return Array.isArray(items) ? items : items.catch(searchFailed);
    } catch (error) {
      return searchFailed(error);
    }
  }, [query, context]);

  // Future async providers may finish out of order. Never let Enter act on
  // an old result while a different query or scope is pending.
  const [settled, setSettled] = useState<{
    request: Promise<PaletteItem[]>;
    items: PaletteItem[];
  }>();
  useEffect(() => {
    if (!result || Array.isArray(result)) return;
    let active = true;
    void result.then((items) => {
      if (active) setSettled({ request: result, items });
    });

    return () => {
      active = false;
    };
  }, [result]);

  if (!result || Array.isArray(result)) return result;
  return settled?.request === result ? settled.items : undefined;
}

function searchFailed(error: unknown): PaletteItem[] {
  console.error('[Palette] search failed', error);
  return [];
}
