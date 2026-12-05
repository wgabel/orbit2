import type { Edge, VisualPorts } from "./workload";

/** Committed visual change. The surviving id is selected; displaced identifies
 * an overwritten target slot (possibly the same id) for cache invalidation.
 */
export interface CableChange {
  readonly id: number;
  readonly displaced: number | null;
}

/** Visual-only cable slots. Stable IDs and bounded batches survive deletion.
 * Mutate on committed UI edits only, never on a pointer move or audio thread.
 * Port metadata is immutable and initial edges must satisfy its cardinality.
 * Musical validation, cycles and undo remain the Rust core's responsibility.
 */
export class CableSlots {
  readonly slots: (Edge | null)[];
  readonly incident: Set<number>[];
  private readonly free: number[] = [];
  private readonly ports: readonly VisualPorts[];
  private count: number;

  constructor(ports: readonly VisualPorts[], edges: readonly Edge[]) {
    this.ports = ports;
    this.slots = edges.map(edge => ({ ...edge }));
    this.incident = Array.from({ length: ports.length }, () => new Set<number>());
    this.count = edges.length;
    this.slots.forEach((edge, id) => {
      if (edge) this.index(id, edge);
    });
  }

  get size(): number {
    return this.count;
  }

  incoming(node: number): number | null {
    let selected: number | null = null;
    for (const id of this.incident[node]) {
      if (this.slots[id]?.to === node && (selected === null || id > selected)) selected = id;
    }
    return selected;
  }

  /** Shared eligibility query for port highlights and committed visual edits.
   * Occupied single inputs remain compatible; invalid and duplicate targets
   * never remove an existing edge. No mutation or allocations on this query.
   */
  canConnect(from: number, to: number, existing: number | null = null): boolean {
    if (!Number.isInteger(from) || !Number.isInteger(to) ||
        from === to || !this.incident[from] || !this.incident[to]) return false;
    const output = this.ports[from].output, input = this.ports[to].input;
    if (output === null || input === null || output !== input.signal) return false;
    const old = existing === null ? null : this.slots[existing];
    if (existing !== null && (!old || old.from !== from || old.to === to)) return false;
    for (const id of this.incident[from]) {
      const edge = this.slots[id];
      if (edge?.from === from && edge.to === to) return false;
    }
    return true;
  }

  /** Validate before changing either endpoint. New connections reuse the
   * displaced slot; reconnections keep their own slot and release the target
   * slot. Multi-input destinations never displace unrelated edges. Synchronous
   * UI-thread transaction; no intermediate state is published to the scene.
   */
  connect(from: number, to: number, existing: number | null = null): CableChange | null {
    if (!this.canConnect(from, to, existing)) return null;
    const displaced = this.ports[to].input?.cardinality === "single" ? this.incoming(to) : null;
    const id = existing ?? displaced ?? this.free.pop() ?? this.slots.length;
    const old = this.slots[id];
    if (displaced !== null && displaced !== id) this.remove(displaced);
    if (old) this.unindex(id, old);
    else this.count++;
    const edge = { from, to };
    this.slots[id] = edge;
    this.index(id, edge);
    return { id, displaced };
  }

  remove(id: number): boolean {
    const edge = this.slots[id];
    if (!edge) return false;
    this.unindex(id, edge);
    this.slots[id] = null;
    this.free.push(id);
    this.count--;
    return true;
  }

  private index(id: number, edge: Edge): void {
    this.incident[edge.from].add(id);
    this.incident[edge.to].add(id);
  }

  private unindex(id: number, edge: Edge): void {
    this.incident[edge.from].delete(id);
    this.incident[edge.to].delete(id);
  }
}
