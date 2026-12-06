import type { RouteResult } from "./obstacle-routing";
import { sourceKey, type Edge } from "./workload";

/** Shared straight source prefixes, before the first rounded bend.
 * Logical edge slots remain authoritative. No unrelated sources are merged.
 * Worker-only analysis of committed routes; no mutation of route vertices.
 */
export interface SourceTrunk {
  readonly source: number;
  readonly sourcePort: number;
  readonly x: number;
  readonly y: number;
  readonly endX: number;
  readonly members: readonly number[];
}

const CORNER_RESERVE = 6;
const MIN_LENGTH = 8;

/** End of the safely shareable straight run, or null if too short.
 * Both worker diagnostics and batch rendering use the identical rule.
 */
export function sourcePrefixEnd(route: RouteResult | null | undefined): number | null {
  if (route?.kind !== "routed") return null;
  const p = route.points;
  if (p.length < 4 || p[1] !== p[3] || p[2] <= p[0]) return null;
  const end = p[2] - CORNER_RESERVE;
  return end - p[0] >= MIN_LENGTH ? end : null;
}

/** Partition the initial horizontal runs into non-overlapping intervals.
 * Each interval records exactly the edges that traverse it. Single-member
 * intervals are omitted. Stable slot order makes results deterministic.
 * Reserve corner clearance even for straight paths, conservatively.
 */
export function sourceTrunks(edges: readonly (Edge | null)[],
  routes: readonly (RouteResult | null)[]): SourceTrunk[] {
  const groups = new Map<string, { source: number; sourcePort: number; x: number; y: number; runs: { id: number; end: number }[] }>();
  for (let id = 0; id < edges.length; id++) {
    const edge = edges[id], route = routes[id];
    if (!edge || route?.kind !== "routed") continue;
    const p = route.points;
    const end = sourcePrefixEnd(route);
    if (end === null) continue;
    const key = sourceKey(edge);
    let group = groups.get(key);
    if (!group) {
      group = { source: edge.from, sourcePort: edge.fromPort ?? 0, x: p[0], y: p[1], runs: [] };
      groups.set(key, group);
    }
    if (group.x !== p[0] || group.y !== p[1]) continue;
    group.runs.push({ id, end });
  }
  const result: SourceTrunk[] = [];
  for (const group of groups.values()) {
    if (group.runs.length < 2) continue;
    const ends = [...new Set(group.runs.map(run => run.end))].sort((a,b) => a-b);
    let start = group.x;
    for (const end of ends) {
      const members = group.runs.filter(run => run.end >= end).map(run => run.id);
      if (members.length < 2) break;
      result.push({ source: group.source, sourcePort: group.sourcePort, x: start, y: group.y, endX: end, members });
      start = end;
    }
  }
  return result;
}

/** Scene-owned scratch for one existing cable batch. Select the longest safe
 * prefix per source, with stable slot order for ties. Never suppress geometry
 * across independently published batches: owner and branch must be rebuilt
 * together on removal, reconnection, worker publication or drag preview.
 * Reuse the map; work is linear in the bounded batch size, not the graph.
 * No call on camera or telemetry ticks and no mutation of routes or edges.
 */
export class BatchTrunks {
  private readonly owners = new Map<string, number>();

  prepare(edges: readonly (Edge | null)[], routes: ReadonlyMap<number, RouteResult>,
    start: number, end: number): void {
    this.owners.clear();
    for (let id = start; id < Math.min(end, edges.length); id++) {
      const edge = edges[id];
      if (!edge) continue;
      const prefix = sourcePrefixEnd(routes.get(id));
      if (prefix === null) continue;
      const key = sourceKey(edge);
      const owner = this.owners.get(key);
      const previous = owner === undefined ? null : sourcePrefixEnd(routes.get(owner));
      if (previous === null || prefix > previous) this.owners.set(key, id);
    }
  }

  /** Only normal batch drawing may omit a prefix. A selected edge is drawn
   * in full, independently of its owner. Missing/unverified routes retain
   * their normal fallback. Caller uses the same snapshot as prepare().
   */
  startX(id: number, edge: Edge, routes: ReadonlyMap<number, RouteResult>): number | undefined {
    const owner = this.owners.get(sourceKey(edge));
    if (owner === undefined || owner === id) return undefined;
    const route = routes.get(id), covering = routes.get(owner);
    if (route?.kind !== "routed" || covering?.kind !== "routed") return undefined;
    if (route.points[0] !== covering.points[0] || route.points[1] !== covering.points[1]) return undefined;
    const end = sourcePrefixEnd(route), covered = sourcePrefixEnd(covering);
    return end !== null && covered !== null ? Math.min(end, covered) : undefined;
  }
}
