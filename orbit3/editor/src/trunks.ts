import type { RouteResult } from "./obstacle-routing";
import type { Edge } from "./workload";

/** Shared straight source prefixes, before the first rounded bend.
 * Logical edge slots remain authoritative. No unrelated sources are merged.
 * Worker-only analysis of committed routes; no mutation of route vertices.
 */
export interface SourceTrunk {
  readonly source: number;
  readonly x: number;
  readonly y: number;
  readonly endX: number;
  readonly members: readonly number[];
}

const CORNER_RESERVE = 6;
const MIN_LENGTH = 8;

/** Partition the initial horizontal runs into non-overlapping intervals.
 * Each interval records exactly the edges that traverse it. Single-member
 * intervals are omitted. Stable slot order makes results deterministic.
 * Reserve corner clearance even for straight paths, conservatively.
 */
export function sourceTrunks(edges: readonly (Edge | null)[],
  routes: readonly (RouteResult | null)[]): SourceTrunk[] {
  const groups = new Map<number, { x: number; y: number; runs: { id: number; end: number }[] }>();
  for (let id = 0; id < edges.length; id++) {
    const edge = edges[id], route = routes[id];
    if (!edge || route?.kind !== "routed") continue;
    const p = route.points;
    if (p[1] !== p[3] || p[2] <= p[0]) continue;
    const end = p[2] - CORNER_RESERVE;
    if (end - p[0] < MIN_LENGTH) continue;
    let group = groups.get(edge.from);
    if (!group) {
      group = { x: p[0], y: p[1], runs: [] };
      groups.set(edge.from, group);
    }
    if (group.x !== p[0] || group.y !== p[1]) continue;
    group.runs.push({ id, end });
  }
  const result: SourceTrunk[] = [];
  for (const [source, group] of groups) {
    if (group.runs.length < 2) continue;
    const ends = [...new Set(group.runs.map(run => run.end))].sort((a,b) => a-b);
    let start = group.x;
    for (const end of ends) {
      const members = group.runs.filter(run => run.end >= end).map(run => run.id);
      if (members.length < 2) break;
      result.push({ source, x: start, y: group.y, endX: end, members });
      start = end;
    }
  }
  return result;
}
