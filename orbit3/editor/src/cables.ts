import type { Edge } from "./workload";

/** Visual-only cable slots. Stable IDs and bounded batches survive deletion.
 * Mutate on committed UI edits only, never on a pointer move or audio thread.
 * Multiple incoming edges are permitted in this synthetic diagnostic; the core
 * will own real signal, cardinality and cycle validation.
 */
export class CableSlots {
  readonly slots: (Edge | null)[];
  readonly incident: Set<number>[];
  private readonly free: number[] = [];
  private count: number;

  constructor(nodeCount: number, edges: readonly Edge[]) {
    this.slots = edges.map(edge => ({ ...edge }));
    this.incident = Array.from({ length: nodeCount }, () => new Set<number>());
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

  /** Shared eligibility query for port highlights and committed visual edits. */
  canConnect(from: number, to: number, existing: number | null = null): boolean {
    if (!Number.isInteger(from) || !Number.isInteger(to) ||
        from === to || !this.incident[from] || !this.incident[to]) return false;
    const old = existing === null ? null : this.slots[existing];
    if (existing !== null && (!old || old.from !== from || old.to === to)) return false;
    for (const id of this.incident[from]) {
      const edge = this.slots[id];
      if (edge?.from === from && edge.to === to) return false;
    }
    return true;
  }

  /** Returns changed slot, or null for invalid, duplicate or unchanged drop. */
  connect(from: number, to: number, existing: number | null = null): number | null {
    if (!this.canConnect(from, to, existing)) return null;
    const old = existing === null ? null : this.slots[existing];
    const id = existing ?? this.free.pop() ?? this.slots.length;
    if (old) this.unindex(id, old);
    else this.count++;
    const edge = { from, to };
    this.slots[id] = edge;
    this.index(id, edge);
    return id;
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
