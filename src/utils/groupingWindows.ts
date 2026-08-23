/** Same-domain tabs that live in another window and should follow the navigating tab. */
export function peerIdsToMoveToWindow(
  peers: readonly { id?: number | undefined; windowId: number }[],
  targetWindowId: number,
): number[] {
  const ids: number[] = [];
  for (const peer of peers) {
    if (peer.id === undefined) continue;
    if (peer.windowId === targetWindowId) continue;
    ids.push(peer.id);
  }
  return ids;
}
