import { ObstacleIndex, routeAroundObstacles, type RouteResult } from "./obstacle-routing";
import { NODE_WIDTH, NODE_HEIGHT, type Edge, type NodePosition } from "./workload";

export interface RouteSnapshot {
  readonly revision: number;
  readonly positions: readonly NodePosition[];
  readonly edges: readonly (Edge | null)[];
}
export interface RouteEntry {
  readonly id: number;
  readonly result: RouteResult | null;
}
export interface RouteReply {
  readonly revision: number;
  readonly changes: readonly RouteEntry[];
  readonly searched: number;
  readonly reused: number;
  readonly elapsedMs: number;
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
      if (!before || p.x !== before.x || p.y !== before.y) moved.add(id);
    }
    const rectangles = snapshot.positions.map((p, id) => ({
      id, left: p.x, top: p.y, right: p.x + NODE_WIDTH, bottom: p.y + NODE_HEIGHT,
    }));
    const index = new ObstacleIndex(rectangles);
    const changedObstacles = moved.size ? new ObstacleIndex(rectangles.filter(r => moved.has(r.id))) : null;
    const entries: (RouteResult | null)[] = [];
    const changes: RouteEntry[] = [];
    let searched = 0, reused = 0;
    for (let id = 0; id < snapshot.edges.length; id++) {
      const edge = snapshot.edges[id];
      if (!edge) { entries.push(null); continue; }
      const before = old?.edges[id];
      const cached = this.entries[id];
      let result: RouteResult;
      let blocked = false;
      if (cached?.kind === "routed" && changedObstacles) {
        const p = cached.points;
        for (let k = 2; k < p.length && !blocked; k += 2) {
          blocked = changedObstacles.blocked(p[k - 2], p[k - 1], p[k], p[k + 1]);
        }
      }
      if (cached && before?.from === edge.from && before.to === edge.to &&
          !moved.has(edge.from) && !moved.has(edge.to) && !blocked &&
          (cached.kind === "routed" || !moved.size)) {
        result = cached;
        reused++;
      } else {
        const a = snapshot.positions[edge.from], b = snapshot.positions[edge.to];
        result = routeAroundObstacles(index, { node: edge.from, x: a.x + NODE_WIDTH, y: a.y + 32 },
          { node: edge.to, x: b.x, y: b.y + 32 }, id);
        searched++;
      }
      entries.push(result);
      changes.push({ id, result });
    }
    this.previous = snapshot;
    this.entries = entries;
    return { revision: snapshot.revision, changes, searched, reused, elapsedMs: performance.now() - started };
  }
}
