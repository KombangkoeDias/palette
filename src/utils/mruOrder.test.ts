import { describe, expect, it } from 'vitest';
import { sortByMruRecency } from './mruOrder';

describe('sortByMruRecency', () => {
  it('orders known URLs by MRU, most recent first', () => {
    const tabs = [
      { url: 'https://facebook.com/', lastAccessed: 1 },
      { url: 'https://notion.so/page', lastAccessed: 99 },
      { url: 'https://mw.com/word', lastAccessed: 2 },
    ];
    const sorted = sortByMruRecency(tabs, [
      'https://mw.com/word',
      'https://facebook.com/',
    ]);
    expect(sorted.map((tab) => tab.url)).toEqual([
      'https://mw.com/word',
      'https://facebook.com/',
      'https://notion.so/page',
    ]);
  });

  it('puts URLs missing from MRU last (Notion SPA rewrite)', () => {
    const tabs = [
      { url: 'https://www.notion.so/final-page-id', lastAccessed: 500 },
      { url: 'https://facebook.com/', lastAccessed: 1 },
    ];
    const sorted = sortByMruRecency(tabs, ['https://www.notion.so/', 'https://facebook.com/']);
    expect(sorted[0]?.url).toBe('https://facebook.com/');
    expect(sorted[1]?.url).toBe('https://www.notion.so/final-page-id');
  });

  it('breaks ties for unknown URLs with lastAccessed', () => {
    const tabs = [
      { url: 'https://a.example/', lastAccessed: 10 },
      { url: 'https://b.example/', lastAccessed: 20 },
    ];
    const sorted = sortByMruRecency(tabs, []);
    expect(sorted.map((tab) => tab.url)).toEqual(['https://b.example/', 'https://a.example/']);
  });
});
