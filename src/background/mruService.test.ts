import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('mruService caching and write coalescing', () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it('hydrates storage once and coalesces MRU + visits into a single storage.local.set', async () => {
    const store: Record<string, unknown> = {
      'palette:mru': ['https://first.example/'],
      'palette:visits': { 'https://first.example/': { count: 2, lastAt: 100 } },
      'palette:hidden-frequent': [],
    };

    const getMock = vi.fn((keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      const out: Record<string, unknown> = {};
      for (const key of list) out[key] = store[key];
      return Promise.resolve(out);
    });
    const setMock = vi.fn((patch: Record<string, unknown>) => {
      Object.assign(store, patch);
      return Promise.resolve();
    });

    vi.stubGlobal('chrome', {
      storage: {
        local: { get: getMock, set: setMock },
      },
    });

    const { getMru, getRankedVisits, recordUrl, removeFrequentSite } = await import('./mruService');

    expect(await getMru()).toEqual(['https://first.example/']);
    expect(await getMru()).toEqual(['https://first.example/']);
    // Second read served from in-memory cache without touching chrome.storage.local.
    expect(getMock).toHaveBeenCalledTimes(1);

    // Recording the existing head is a complete no-op.
    expect(await recordUrl('https://first.example/')).toBe(false);
    expect(setMock).not.toHaveBeenCalled();

    // Recording a new URL writes both MRU and visits in 1 single set() call.
    expect(await recordUrl('https://second.example/page')).toBe(true);
    expect(getMock).toHaveBeenCalledTimes(1);
    expect(setMock).toHaveBeenCalledTimes(1);
    expect(await getMru()).toEqual(['https://second.example/page', 'https://first.example/']);

    const ranked = await getRankedVisits(10);
    expect(ranked.map((r) => r.url)).toEqual([
      'https://first.example/',
      'https://second.example/page',
    ]);
    expect(getMock).toHaveBeenCalledTimes(1);

    await removeFrequentSite('second.example');
    expect(setMock).toHaveBeenCalledTimes(2);
    expect(await getMru()).toEqual(['https://first.example/']);
  });
});
