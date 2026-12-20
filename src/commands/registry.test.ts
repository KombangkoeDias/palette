import { describe, expect, it, vi } from 'vitest';
import * as search from '../services/search';
import type { PaletteTab } from '../types/tab';
import { searchCommands } from './registry';

function tab(id: number, title: string): PaletteTab {
  return {
    id,
    title,
    windowId: 1,
    url: `https://example.org/${title}`,
    hostname: 'example.org',
    pinned: false,
    audible: false,
    muted: false,
    lastAccessed: id,
  };
}

describe('tab search fast path', () => {
  it('returns recent tabs synchronously and indexes only on the first real query', () => {
    const createIndex = vi.spyOn(search, 'createTabFuse');
    const docs = tab(1, 'Docs');
    const context = { tabs: [docs, tab(2, 'Notes')], mru: [docs.url] };
    expect(searchCommands('', context)).toMatchObject([{ title: 'Docs' }, { title: 'Notes' }]);
    expect(searchCommands(' ', context)).toMatchObject([{ title: 'Docs' }, { title: 'Notes' }]);
    expect(createIndex).not.toHaveBeenCalled();
    expect(searchCommands('docs', context)).toMatchObject([{ title: 'Docs' }]);
    expect(searchCommands('notes', context)).toMatchObject([{ title: 'Notes' }]);
    expect(createIndex).toHaveBeenCalledOnce();

    const updated = { ...context, tabs: [tab(3, 'Chat')] };
    expect(searchCommands('docs', updated)).toEqual([]);
    expect(createIndex).toHaveBeenCalledTimes(2);
    createIndex.mockRestore();
  });
});
