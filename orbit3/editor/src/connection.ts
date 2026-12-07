/** Source identity is independent of a captured pointer and camera. */
export interface ConnectionSource {
  readonly from: number;
  readonly fromPort?: number;
  readonly existing: number | null;
}

export interface ConnectionCommit {
  readonly id: number;
  readonly source: ConnectionSource;
  readonly to: number;
}

/** Feature state only. The caller owns previews, overlay and gesture handling.
 * The commit adapter validates and applies a complete edit atomically.
 * Invalid targets leave the source and original connection intact.
 */
export class ConnectionController {
  private source: ConnectionSource | null = null;

  get pending(): ConnectionSource | null {
    return this.source;
  }

  begin(source: ConnectionSource): void {
    this.source = { from: source.from, existing: source.existing,
      ...(source.fromPort ? { fromPort: source.fromPort } : {}) };
  }

  complete(to: number, commit: (source: ConnectionSource, to: number, toPort: number) => number | null,
    toPort = 0): ConnectionCommit | null {
    const source = this.source;
    if (!source) return null;
    const id = commit(source, to, toPort);
    if (id === null) return null;
    this.source = null;
    return { id, source, to };
  }

  cancel(): void {
    this.source = null;
  }
}
