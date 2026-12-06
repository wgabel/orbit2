import { ObstacleIndex, routeAroundObstacles, type RouteResult } from "./obstacle-routing";
import { TrackIndex } from "./tracks";
import { crossingLayout } from "./crossings";
import { sourceTrunks } from "./trunks";
import { nodeWidth, nodeHeight, portY, type Edge, type NodePosition } from "./workload";

export interface RouteSnapshot {
  readonly revision: number;
  readonly positions: readonly NodePosition[];
  readonly edges: readonly (Edge | null)[];
}
export interface RouteEntry {
  readonly id: number;
  readonly result: RouteResult | null;
  readonly gaps: readonly number[];
}
export interface RouteReply {
  readonly revision: number;
  readonly changes: readonly RouteEntry[];
  readonly searched: number;
  readonly reused: number;
  readonly elapsedMs: number;
  readonly trackConflictLength: number;
  readonly crossingGapCount: number;
  readonly sharedTrunkCount: number;
  readonly sharedTrunkSavings: number;
}

/** Worker-owned cache. Full immutable snapshots allow recovery after skipped
 * revisions; only changed endpoints, newly blocked paths and failed routes
 * on layout changes require search. Returns a complete result for every live
 * slot, so a client can safely discard an entire stale reply.
 */
export class RouteCache {
  private previous: RouteSnapshot | null = null;
  private entries: (RouteResult | null)[] = [];

  update(snapshot: RouteSnapshot): RouteReply {
    const started = performance.now();
    const old = this.previous;
    const moved = new Set<number>();
    for (let id = 0; id < snapshot.positions.length; id++) {
      const p = snapshot.positions[id], before = old?.positions[id];
      if (!before || p.x !== before.x || p.y !== before.y ||
          nodeWidth(p) !== nodeWidth(before) || nodeHeight(p) !== nodeHeight(before)) moved.add(id);
    }
    const rectangles = snapshot.positions.map((p, id) => ({
      id, left: p.x, top: p.y, right: p.x + nodeWidth(p), bottom: p.y + nodeHeight(p),
    }));
    const index = new ObstacleIndex(rectangles);
    const changedObstacles = moved.size ? new ObstacleIndex(rectangles.filter(r => moved.has(r.id))) : null;
    const entries: (RouteResult | null)[] = Array(snapshot.edges.length).fill(null);
    const tracks = new TrackIndex();
    const pending: number[] = [];
    let trackConflictLength = 0;
    function reserve(result: RouteResult): void {
      if (result.kind !== "routed") return;
      trackConflictLength += tracks.conflictLength(result.points);
      tracks.reserve(result.points);
    }
    const changes: RouteEntry[] = [];
    let searched = 0, reused = 0;
    for (let id = 0; id < snapshot.edges.length; id++) {
      const edge = snapshot.edges[id];
      if (!edge) continue;
      const before = old?.edges[id];
      const cached = this.entries[id];
      let blocked = false;
      if (cached?.kind === "routed" && changedObstacles) {
        const p = cached.points;
        for (let k = 2; k < p.length && !blocked; k += 2) {
          blocked = changedObstacles.blocked(p[k - 2], p[k - 1], p[k], p[k + 1]);
        }
      }
      if (cached && before?.from === edge.from && before.to === edge.to &&
          (before.fromPort ?? 0) === (edge.fromPort ?? 0) &&
          (before.toPort ?? 0) === (edge.toPort ?? 0) &&
          !moved.has(edge.from) && !moved.has(edge.to) && !blocked &&
          (cached.kind === "routed" || !moved.size)) {
        entries[id] = cached;
        reserve(cached);
        reused++;
      } else pending.push(id);
    }
    // Reserve all unaffected paths first, including higher slot IDs. New
    // routes yield to existing tracks rather than moving unrelated cables.
    for (const id of pending) {
      const edge = snapshot.edges[id]!;
      const a = snapshot.positions[edge.from], b = snapshot.positions[edge.to];
      const result = routeAroundObstacles(index,
        { node: edge.from, x: a.x + nodeWidth(a), y: a.y + portY(edge.fromPort) },
        { node: edge.to, x: b.x, y: b.y + portY(edge.toPort) }, id, tracks);
      entries[id] = result;
      reserve(result);
      searched++;
    }
    const crossing = crossingLayout(entries);
    const trunks = sourceTrunks(snapshot.edges, entries);
    const sharedTrunkSavings = trunks.reduce((sum, trunk) => sum + (trunk.endX - trunk.x) * (trunk.members.length - 1), 0);
    for (let id = 0; id < entries.length; id++) {
      if (entries[id]) changes.push({ id, result: entries[id], gaps: crossing.gaps.get(id) ?? [] });
    }
    this.previous = snapshot;
    this.entries = entries;
    return { revision: snapshot.revision, changes, searched, reused, elapsedMs: performance.now() - started, trackConflictLength, crossingGapCount: crossing.count, sharedTrunkCount: trunks.length, sharedTrunkSavings };
  }
}
