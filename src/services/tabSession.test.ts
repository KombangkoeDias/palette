import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PaletteSnapshot } from '../types/messages';
import { getTabSnapshot, startTabSession, stopTabSession, subscribeTabs } from './tabSession';

const { sendRpc, subscribeSnapshot } = vi.hoisted(() => ({
  sendRpc: vi.fn<() => Promise<PaletteSnapshot | undefined>>(),
  subscribeSnapshot: vi.fn<(push: (next: PaletteSnapshot) => void) => () => void>(),
}));
vi.mock('./messaging', () => ({ sendRpc, subscribeSnapshot }));

function prepareRead(): {
  reply: (snapshot: PaletteSnapshot | undefined) => void;
  result: Promise<PaletteSnapshot | undefined>;
  disconnect: () => void;
  push: (snapshot: PaletteSnapshot) => void;
} {
  let reply!: (snapshot: PaletteSnapshot | undefined) => void;
  const result = new Promise<PaletteSnapshot | undefined>((resolve) => {
    reply = resolve;
  });
  const disconnect = vi.fn();
  let push!: (next: PaletteSnapshot) => void;
  subscribeSnapshot.mockImplementationOnce((listener) => {
    push = listener;
    return disconnect;
  });
  sendRpc.mockReturnValueOnce(result);
  return {
    reply,
    result,
    disconnect,
    push(snapshot) {
      push(snapshot);
    },
  };
}

const first = { tabs: [], mru: ['first'] };
const latest = { tabs: [], mru: ['latest'] };

describe('palette snapshot lifetime', () => {
  afterEach(() => {
    stopTabSession();
    vi.clearAllMocks();
  });

  it('adopts the initial result without another request and releases it on close', async () => {
    const read = prepareRead();
    startTabSession();
    read.reply(first);
    await read.result;
    expect(getTabSnapshot()).toBe(first);
    const notify = vi.fn();
    const close = subscribeTabs(notify);
    expect(sendRpc).toHaveBeenCalledOnce();
    expect(subscribeSnapshot).toHaveBeenCalledOnce();
    read.push(latest);
    expect(notify).toHaveBeenCalledOnce();
    expect(getTabSnapshot()).toBe(latest);
    close();
    expect(read.disconnect).toHaveBeenCalledOnce();
    expect(getTabSnapshot()).toBeUndefined();
  });

  it('keeps a push received during import over a late initial reply', async () => {
    const read = prepareRead();
    startTabSession();
    read.push(latest);
    const notify = vi.fn();
    const close = subscribeTabs(notify);
    read.reply(first);
    await read.result;
    expect(getTabSnapshot()).toBe(latest);
    expect(notify).not.toHaveBeenCalled();
    close();
  });

  it('keeps listening for updates if the initial snapshot is unavailable', async () => {
    const read = prepareRead();
    const close = subscribeTabs(vi.fn());
    // Chrome may deliver an empty reply when the worker could not answer.
    read.reply(undefined);
    await read.result;
    expect(getTabSnapshot()).toEqual({ tabs: [], mru: [] });
    read.push(latest);
    expect(getTabSnapshot()).toBe(latest);
    close();
  });

  it('reopens fresh and ignores responses and pushes from a dismissed open', async () => {
    const old = prepareRead();
    startTabSession();
    stopTabSession();
    const next = prepareRead();
    const notify = vi.fn();
    const close = subscribeTabs(notify);
    old.reply(first);
    old.push(first);
    await old.result;
    expect(getTabSnapshot()).toBeUndefined();
    expect(notify).not.toHaveBeenCalled();
    next.reply(latest);
    await next.result;
    expect(getTabSnapshot()).toBe(latest);
    expect(notify).toHaveBeenCalledOnce();
    close();
  });
});
