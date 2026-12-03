/** Synthetic visual workload, independent of musical graph or audio ownership. */
export type WorkloadKind = "static" | "dynamic";

export const NODE_WIDTH = 156;
export const NODE_HEIGHT = 96;
const STEP_X = 192;
const STEP_Y = 124;
const COLUMNS = 25;

export interface NodePosition {
  readonly x: number;
  readonly y: number;
}

export interface Edge {
  readonly from: number;
  readonly to: number;
}

export interface Workload {
  readonly positions: readonly NodePosition[];
  readonly edges: readonly Edge[];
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
    edges.push({ from: i, to: (i + COLUMNS) % count });
  }
  return {
    positions,
    edges,
    dynamic: kind === "dynamic",
    width: (COLUMNS - 1) * STEP_X + NODE_WIDTH,
    height: (Math.ceil(count / COLUMNS) - 1) * STEP_Y + NODE_HEIGHT,
  };
}
