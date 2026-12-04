import { TRACK_SPACING, type TrackIndex } from "./tracks";

/** World-coordinate routing data, independent of DOM, Pixi and musical graph.
 * Rectangles describe node bodies, excluding ports; IDs are stable node IDs.
 */
export interface Obstacle {
  readonly id: number;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface RoutedPort {
  readonly node: number;
  readonly x: number;
  readonly y: number;
}

export type RouteResult =
  | { readonly kind: "routed"; readonly points: readonly number[]; readonly candidates: number }
  | { readonly kind: "unrouted"; readonly candidates: number };

const CELL = 192;
// Reserve 6 units for the existing corner rounding plus 4 for clearance.
export const ROUTE_CLEARANCE = 10;
const STUB = 12;
const MAX_CELL_SPAN = 256;

/** Immutable spatial index for a committed layout snapshot. Segment queries
 * test expanded rectangle interiors; touching their boundary is permitted.
 * Own-port escape/arrival segments may ignore exactly their own rectangle.
 * Long queries use a bounded-by-node-count scan rather than iterating
 * arbitrarily many empty cells. Build once per worker layout revision.
 */
export class ObstacleIndex {
  private readonly obstacles: Obstacle[];
  private readonly byId = new Map<number, Obstacle>();
  private readonly cells = new Map<string, Obstacle[]>();
  private readonly large: Obstacle[] = [];
  readonly top: number;
  readonly bottom: number;

  constructor(rectangles: readonly Obstacle[]) {
    let top = Infinity, bottom = -Infinity;
    this.obstacles = rectangles.map(rect => ({
      id: rect.id, left: rect.left - ROUTE_CLEARANCE, right: rect.right + ROUTE_CLEARANCE,
      top: rect.top - ROUTE_CLEARANCE, bottom: rect.bottom + ROUTE_CLEARANCE,
    }));
    for (const rect of this.obstacles) {
      this.byId.set(rect.id, rect);
      top = Math.min(top, rect.top);
      bottom = Math.max(bottom, rect.bottom);
      const x0 = Math.floor(rect.left / CELL), x1 = Math.floor(rect.right / CELL);
      const y0 = Math.floor(rect.top / CELL), y1 = Math.floor(rect.bottom / CELL);
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > MAX_CELL_SPAN) {
        this.large.push(rect);
        continue;
      }
      for (let y = y0; y <= y1; y++) {
        for (let x = x0; x <= x1; x++) {
          const key = x + ":" + y;
          const entries = this.cells.get(key);
          if (entries) entries.push(rect);
          else this.cells.set(key, [rect]);
        }
      }
    }
    this.top = Number.isFinite(top) ? top : 0;
    this.bottom = Number.isFinite(bottom) ? bottom : 0;
  }

  get(id: number): Obstacle | undefined {
    return this.byId.get(id);
  }

  /** Only axis-aligned finite segments are legal inputs. No false negatives
   * for an obstacle interior, including obstacles spanning multiple cells.
   */
  blocked(x1: number, y1: number, x2: number, y2: number, ignore: number | null = null): boolean {
    if (x1 !== x2 && y1 !== y2) throw new Error("Non-orthogonal segment");
    const l = Math.min(x1, x2), r = Math.max(x1, x2);
    const t = Math.min(y1, y2), b = Math.max(y1, y2);
    const intersects = (rect: Obstacle): boolean =>
      rect.id !== ignore && l < rect.right && r > rect.left && t < rect.bottom && b > rect.top;
    const cx0 = Math.floor(l / CELL), cx1 = Math.floor(r / CELL);
    const cy0 = Math.floor(t / CELL), cy1 = Math.floor(b / CELL);
    if ((cx1 - cx0 + 1) * (cy1 - cy0 + 1) > MAX_CELL_SPAN) {
      return this.obstacles.some(intersects);
    }
    if (this.large.some(intersects)) return true;
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) {
        if (this.cells.get(cx + ":" + cy)?.some(intersects)) return true;
      }
    }
    return false;
  }
}

/** Deterministic bounded corridor search. Choose the shortest clear candidate
 * with a modest bend penalty, preserving right-facing output/left-facing input.
 * This is a first-pass router, not a complete maze solver. An explicit unrouted
 * result means no candidate worked, NOT proof that no path exists. Caller must
 * expose fallback status. Run on committed snapshots in a worker, not rAF.
 */
export function routeAroundObstacles(
  index: ObstacleIndex, from: RoutedPort, to: RoutedPort, slot = 0, tracksInUse?: TrackIndex,
): RouteResult {
  const sx = from.x + STUB, tx = to.x - STUB;
  const sy = from.y, ty = to.y;
  let candidates = 0;
  if (from.node === to.node ||
      index.blocked(from.x, sy, sx, sy, from.node) ||
      index.blocked(tx, ty, to.x, ty, to.node)) return { kind: "unrouted", candidates };

  let best: number[] | null = null;
  let bestScore = Infinity;
  let bestConflict = Infinity;
  // Include all endpoint stubs when checking and scoring, but only allow
  // the source/destination body's own intersection on its respective stub.
  function consider(middle: readonly number[]): void {
    candidates++;
    const route = [from.x, sy, sx, sy, ...middle, tx, ty, to.x, ty];
    let length = 0, bends = 0, priorAxis = 0;
    for (let i = 2; i < route.length; i += 2) {
      const x1 = route[i - 2], y1 = route[i - 1], x2 = route[i], y2 = route[i + 1];
      if (x1 === x2 && y1 === y2) continue;
      if (x1 !== x2 && y1 !== y2) return;
      if (i !== 2 && i !== route.length - 2 && index.blocked(x1, y1, x2, y2)) return;
      const axis = x1 === x2 ? 2 : 1;
      if (priorAxis && axis !== priorAxis) bends++;
      priorAxis = axis;
      length += Math.abs(x2 - x1) + Math.abs(y2 - y1);
    }
    const score = length + bends * 12;
    // Remove redundant vertices on forward straight runs, not reversals.
    const normalized: number[] = [];
    for (let i = 0; i < route.length; i += 2) {
      const x = route[i], y = route[i + 1], n = normalized.length;
      if (n >= 2 && normalized[n - 2] === x && normalized[n - 1] === y) continue;
      if (n >= 4 &&
          ((normalized[n - 4] === x && normalized[n - 2] === x &&
            (normalized[n - 1] - normalized[n - 3]) * (y - normalized[n - 1]) >= 0) ||
           (normalized[n - 3] === y && normalized[n - 1] === y &&
            (normalized[n - 2] - normalized[n - 4]) * (x - normalized[n - 2]) >= 0))) {
        normalized[n - 2] = x; normalized[n - 1] = y;
      } else normalized.push(x, y);
    }
    const conflict = tracksInUse?.conflictLength(normalized) ?? 0;
    // Prefer fewer overlapping/too-close parallel segments; use length and
    // bends to break ties. Never sacrifice obstacle clearance for spacing.
    if (conflict > bestConflict || (conflict === bestConflict && score >= bestScore)) return;
    best = normalized;
    bestScore = score;
    bestConflict = conflict;
  }

  const offset = (slot % 5 - 2) * 4;
  // Forward routes can stay in a narrow channel between port stubs.
  // Never send a route backwards through its own port stub.
  if (sx <= tx) {
    if (sy === ty) {
      consider([]);
      // A clear straight forward path is globally shortest; do not search
      // detours for the common adjacent-node case.
      if (best !== null && bestConflict === 0) return { kind: "routed", points: best, candidates };
    }
    const center = (sx + tx) / 2;
    const lanes = new Set([center + offset, center, sx, tx, center - 12, center + 12]);
    if (tracksInUse) for (const shift of [-8, -4, 4, 8]) lanes.add(center + shift);
    for (const lane of lanes) {
      if (lane >= sx && lane <= tx) consider([lane, sy, lane, ty]);
    }
  }

  // Horizontal corridor candidates above/below endpoint bodies, between
  // endpoint rows, and outside the whole layout. Local lane offsets are
  // preferences only; global track reservation is a subsequent stage.
  const a = index.get(from.node), b = index.get(to.node);
  const mid = (sy + ty) / 2;
  const tracks = new Set<number>([mid + offset, mid, sy - 24, sy + 24, ty - 24, ty + 24,
    mid - 12, mid + 12, index.top - 4, index.bottom + 4]);
  for (const rect of [a, b]) {
    if (rect) {
      tracks.add(rect.top - 4);
      tracks.add(rect.bottom + 4);
      tracks.add(rect.top);
      tracks.add(rect.bottom);
    }
  }
  if (tracksInUse) {
    for (const base of [mid, a?.top, a?.bottom, b?.top, b?.bottom]) {
      if (base === undefined) continue;
      tracks.add(base - TRACK_SPACING);
      tracks.add(base + TRACK_SPACING);
    }
  }
  for (const track of tracks) {
    // At least one vertical turn on both sides; no backwards collinear stub.
    if (track !== sy && track !== ty) consider([sx, track, tx, track]);
  }
  // Additional bounded alternatives shift the vertical legs into adjacent
  // free lanes. Each extra path still passes the identical obstacle checks.
  if (tracksInUse && bestConflict > 0) {
    for (const shift of [TRACK_SPACING, TRACK_SPACING * 2]) {
      for (const track of [mid, a?.top, a?.bottom, b?.top, b?.bottom]) {
        if (track === undefined || track === sy || track === ty) continue;
        consider([sx + shift, sy, sx + shift, track, tx - shift, track, tx - shift, ty]);
      }
    }
  }
  return best === null ? { kind: "unrouted", candidates } : { kind: "routed", points: best, candidates };
}
