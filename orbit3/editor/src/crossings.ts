import type { RouteResult } from "./obstacle-routing";

/** A crossing bridge is a short gap in the vertical underpass, not a junction.
 * All coordinates are world units. Leave room for the 6-unit rounded corners
 * plus the 3-unit gap and stroke width; no new geometry outside the route.
 */
export const CROSSING_GAP_RADIUS = 3;
const END_MARGIN = 10;
const MIN_GAP_SEPARATION = 10;

interface Horizontal {
  readonly id: number;
  readonly y: number;
  readonly left: number;
  readonly right: number;
}
export interface CrossingLayout {
  /** Packed [ending vertex index, crossing y] pairs in traversal order. */
  readonly gaps: ReadonlyMap<number, readonly number[]>;
  readonly count: number;
}

/** Worker-only geometry pass over committed, successfully routed paths.
 * Sort horizontal segments once; binary-search each vertical segment's
 * eligible y range. Strict interior intersections only, no self-crossings,
 * no endpoints/corners, no duplicate gaps at coincident crossings.
 * Dense crossings closer than MIN_GAP_SEPARATION keep the first in traversal
 * order. No topology changes, no animation/zoom-dependent search.
 */
export function crossingLayout(routes: readonly (RouteResult | null)[]): CrossingLayout {
  const horizontal: Horizontal[] = [];
  for (let id = 0; id < routes.length; id++) {
    const route = routes[id];
    if (route?.kind !== "routed") continue;
    const p = route.points;
    for (let k = 2; k < p.length; k += 2) {
      if (p[k - 1] !== p[k + 1]) continue;
      const left = Math.min(p[k - 2], p[k]), right = Math.max(p[k - 2], p[k]);
      if (right - left <= END_MARGIN * 2) continue;
      horizontal.push({ id, y: p[k + 1], left, right });
    }
  }
  horizontal.sort((a, b) => a.y - b.y || a.id - b.id || a.left - b.left);
  const gaps = new Map<number, number[]>();
  let count = 0;
  for (let id = 0; id < routes.length; id++) {
    const route = routes[id];
    if (route?.kind !== "routed") continue;
    const p = route.points;
    for (let k = 2; k < p.length; k += 2) {
      if (p[k - 2] !== p[k]) continue;
      const x = p[k], y1 = p[k - 1], y2 = p[k + 1];
      const top = Math.min(y1, y2) + END_MARGIN, bottom = Math.max(y1, y2) - END_MARGIN;
      if (bottom < top) continue;
      let lo = 0, hi = horizontal.length;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (horizontal[mid].y < top) lo = mid + 1;
        else hi = mid;
      }
      const candidates: number[] = [];
      for (let i = lo; i < horizontal.length && horizontal[i].y <= bottom; i++) {
        const h = horizontal[i];
        if (h.id !== id && x >= h.left + END_MARGIN && x <= h.right - END_MARGIN) {
          if (candidates.at(-1) !== h.y) candidates.push(h.y);
        }
      }
      if (y2 < y1) candidates.reverse();
      let previous: number | null = null;
      for (const y of candidates) {
        if (previous !== null && Math.abs(y - previous) < MIN_GAP_SEPARATION) continue;
        let list = gaps.get(id);
        if (!list) { list = []; gaps.set(id, list); }
        list.push(k / 2, y);
        previous = y;
        count++;
      }
    }
  }
  return { gaps, count };
}
