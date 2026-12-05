/** Synthetic visual workload, independent of musical graph or audio ownership. */
export type WorkloadKind = "static" | "dynamic" | "dynamic-single";

/** Immutable port order within one visual projection. The core owns actual
 * musical port identities and validation; visual indices are projection-local.
 */
export type VisualSignal = "audio" | "control";
export interface VisualInput {
  readonly signal: VisualSignal;
  readonly cardinality: "single" | "multiple";
}
export interface VisualPorts {
  readonly inputs: readonly VisualInput[];
  readonly outputs: readonly VisualSignal[];
}

export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 96;
const STEP_X = 192;
const STEP_Y = 124;
const COLUMNS = 25;

export interface NodePosition {
  readonly x: number;
  readonly y: number;
}

/** Node indices plus local port indices. Omitted port means index zero,
 * preserving the compact single-port synthetic workload representation.
 */
export interface Edge {
  readonly from: number;
  readonly to: number;
  readonly fromPort?: number;
  readonly toPort?: number;
}

export function portY(index = 0): number {
  return 32 + index * 16;
}

/** Source identity for committed route grouping; never group two outputs
 * merely because they belong to the same node or share coordinates.
 */
export function sourceKey(edge: Edge): string {
  return edge.from + ":" + (edge.fromPort ?? 0);
}

export interface Workload {
  readonly positions: readonly NodePosition[];
  readonly edges: readonly Edge[];
  readonly ports: readonly VisualPorts[];
  readonly dynamic: boolean;
  readonly width: number;
  readonly height: number;
}

/** Fixed deterministic geometry. Allocate only when switching workloads. */
export function createWorkload(kind: WorkloadKind): Workload {
  const count = kind === "static" ? 1000 : 500;
  const positions = Array.from({ length: count }, (_, i) => ({
    x: (i % COLUMNS) * STEP_X,
    y: Math.floor(i / COLUMNS) * STEP_Y,
  }));
  const edges: Edge[] = [];
  for (let i = 0; i < count; i++) {
    edges.push({ from: i, to: (i + 1) % count });
    if (kind !== "dynamic-single") edges.push({ from: i, to: (i + COLUMNS) % count });
  }
  return {
    positions,
    edges,
    ports: positions.map(() => ({
      inputs: [{ signal: "audio", cardinality: kind === "dynamic-single" ? "single" : "multiple" }],
      outputs: ["audio"],
    })),
    dynamic: kind !== "static",
    width: (COLUMNS - 1) * STEP_X + NODE_WIDTH,
    height: (Math.ceil(count / COLUMNS) - 1) * STEP_Y + NODE_HEIGHT,
  };
}
