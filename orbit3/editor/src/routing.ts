import { CROSSING_GAP_RADIUS } from "./crossings";

export type CableStyle = "bezier" | "orthogonal" | "obstacle" | "obstacle-trunks";

const STUB = 12;
const RADIUS = 6;
const LANE_SPACING = 4;

/** Minimal drawing contract shared by cached batches, selection and previews.
 * A renderer supplies this sink; routing has no Pixi, DOM or audio dependency.
 */
export interface PathSink {
  moveTo(x: number, y: number): unknown;
  lineTo(x: number, y: number): unknown;
  quadraticCurveTo(cx: number, cy: number, x: number, y: number): unknown;
  bezierCurveTo(cx1: number, cy1: number, cx2: number, cy2: number, x: number, y: number): unknown;
}

/** Write up to six orthogonal vertices into caller-owned storage (12 numbers).
 * Endpoints are right-facing output and left-facing input. Rounded rendering
 * is separate. Stable slot IDs stagger forward lanes; not an obstacle solver.
 * Finite coordinates and sufficient scratch capacity are caller preconditions.
 * No per-route allocation; output count is the number of vertices.
 */
export function orthogonalVertices(
  points: Float64Array, x1: number, y1: number, x2: number, y2: number, slot: number,
): number {
  points[0] = x1; points[1] = y1;
  if (x2 - x1 >= STUB * 2) {
    if (y1 === y2) {
      points[2] = x2; points[3] = y2;
      return 2;
    }
    const lane = Math.max(x1 + STUB, Math.min(x2 - STUB,
      (x1 + x2) / 2 + (slot % 5 - 2) * LANE_SPACING));
    points[2] = lane; points[3] = y1;
    points[4] = lane; points[5] = y2;
    points[6] = x2; points[7] = y2;
    return 4;
  }
  // Reverse-facing or tightly spaced ports need a dogleg with outward stubs.
  // Reserve a nonzero vertical leg even for coincident or same-row endpoints.
  const detour = Math.abs(y2 - y1) >= STUB * 2 ?
    (y1 + y2) / 2 : Math.min(y1, y2) - STUB * 2 - (slot % 5) * LANE_SPACING;
  points[2] = x1 + STUB; points[3] = y1;
  points[4] = x1 + STUB; points[5] = detour;
  points[6] = x2 - STUB; points[7] = detour;
  points[8] = x2 - STUB; points[9] = y2;
  points[10] = x2; points[11] = y2;
  return 6;
}

/** UI-thread, non-reentrant, scene-owned strategy with reusable scratch.
 * Bounds describe the last drawn path, including Bézier control points or
 * orthogonal corner vertices, conservatively enclosing its rounded geometry.
 * Caller adds stroke padding. No path calculations on camera/telemetry ticks.
 */
export class CableRouter {
  private readonly points = new Float64Array(12);
  left = 0;
  top = 0;
  right = 0;
  bottom = 0;

  readonly style: CableStyle;

  constructor(style: CableStyle) {
    this.style = style;
  }

  draw(sink: PathSink, x1: number, y1: number, x2: number, y2: number, slot = 0): void {
    this.left = Math.min(x1, x2);
    this.right = Math.max(x1, x2);
    this.top = Math.min(y1, y2);
    this.bottom = Math.max(y1, y2);
    if (this.style === "bezier") {
      sink.moveTo(x1, y1);
      const offset = Math.min(64, Math.abs(x2 - x1) / 2);
      sink.bezierCurveTo(x1 + offset, y1, x2 - offset, y2, x2, y2);
      this.left = Math.min(this.left, x2 - offset);
      this.right = Math.max(this.right, x1 + offset);
      return;
    }
    const count = orthogonalVertices(this.points, x1, y1, x2, y2, slot);
    this.drawVertices(sink, this.points, count);
  }

  /** Render cached worker vertices using the same rounding and bounds contract.
   * Optional startX omits only a verified shared initial straight prefix:
   * caller guarantees it precedes the first rounded corner and is covered
   * by another path in the same batch. Bounds remain conservatively full.
   * Selection and previews omit this argument to draw their full path.
   */
  drawVertices(sink: PathSink, p: ArrayLike<number>, count = p.length / 2,
    gaps?: readonly number[], startX?: number): void {
    const x2 = p[2 * count - 2], y2 = p[2 * count - 1];
    this.left = Math.min(p[0], x2);
    this.right = Math.max(p[0], x2);
    this.top = Math.min(p[1], y2);
    this.bottom = Math.max(p[1], y2);
    sink.moveTo(startX ?? p[0], p[1]);
    let gapIndex = 0;
    for (let i = 1; i < count - 1; i++) {
      const x = p[2 * i], y = p[2 * i + 1];
      this.left = Math.min(this.left, x);
      this.right = Math.max(this.right, x);
      this.top = Math.min(this.top, y);
      this.bottom = Math.max(this.bottom, y);
      const dx1 = p[2 * i - 2] - x, dy1 = p[2 * i - 1] - y;
      const dx2 = p[2 * i + 2] - x, dy2 = p[2 * i + 3] - y;
      const len1 = Math.abs(dx1) + Math.abs(dy1);
      const len2 = Math.abs(dx2) + Math.abs(dy2);
      const radius = Math.min(RADIUS, len1 / 2, len2 / 2);
      if (radius === 0) {
        gapIndex = this.drawStraight(sink, p, i, x, y, gaps, gapIndex);
        continue;
      }
      gapIndex = this.drawStraight(sink, p, i, x + dx1 / len1 * radius,
        y + dy1 / len1 * radius, gaps, gapIndex);
      sink.quadraticCurveTo(x, y, x + dx2 / len2 * radius, y + dy2 / len2 * radius);
    }
    this.drawStraight(sink, p, count - 1, x2, y2, gaps, gapIndex);
  }

  /** Gaps are sorted in traversal order by the worker. Consume them with
   * one cursor; no per-path closure or extra geometry allocation here. */
  private drawStraight(sink: PathSink, p: ArrayLike<number>, segment: number,
    x: number, y: number, gaps: readonly number[] | undefined, gapIndex: number): number {
    if (gaps) {
      while (gapIndex < gaps.length && gaps[gapIndex] === segment) {
        const center = gaps[gapIndex + 1];
        const direction = Math.sign(p[2 * segment + 1] - p[2 * segment - 1]);
        sink.lineTo(x, center - direction * CROSSING_GAP_RADIUS);
        sink.moveTo(x, center + direction * CROSSING_GAP_RADIUS);
        gapIndex += 2;
      }
    }
    sink.lineTo(x, y);
    return gapIndex;
  }
}
