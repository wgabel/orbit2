/** Application-thread wire contract for the Rust session.
 * The catalog and document are returned by the core; no mirrored validation
 * rules, graph mutation, history, audio state or per-control process launches.
 */
export interface PortSpec {
  readonly id: string;
  readonly signal: "audio" | "control";
  readonly modulation: boolean;
}
export interface ParameterSpec {
  readonly id: string;
  readonly default: number;
  readonly min: number;
  readonly max: number;
}
export interface NodeSpec {
  readonly kind: string;
  readonly inputs: readonly PortSpec[];
  readonly outputs: readonly PortSpec[];
  readonly parameters: readonly ParameterSpec[];
}
export interface MusicalNode {
  readonly id: string;
  readonly kind: string;
  readonly parameters: Readonly<Record<string, number>>;
}
export interface Endpoint {
  readonly node: string;
  readonly port: string;
}
export interface Connection {
  readonly from: Endpoint;
  readonly to: Endpoint;
  readonly amount: number;
}
export interface Patch {
  readonly schema_version: number;
  readonly nodes: readonly MusicalNode[];
  readonly connections: readonly Connection[];
}
export type Edit =
  | { readonly op: "add_node"; readonly id: string; readonly kind: string }
  | { readonly op: "remove_node"; readonly id: string }
  | { readonly op: "set_parameter"; readonly node: string; readonly parameter: string; readonly value: number }
  | { readonly op: "connect" | "disconnect"; readonly connection: Connection }
  | { readonly op: "set_connection_amount"; readonly from: Endpoint; readonly to: Endpoint; readonly amount: number };

export type SessionCommand =
  | { readonly command: "catalog" | "snapshot" | "undo" | "redo" }
  | { readonly command: "apply"; readonly edits: readonly Edit[] };

export type SessionReply =
  | { readonly status: "catalog"; readonly nodes: readonly NodeSpec[] }
  | { readonly status: "snapshot"; readonly patch: Patch }
  | { readonly status: "applied"; readonly changed: boolean }
  | { readonly status: "error"; readonly error: { readonly code: string; readonly detail?: unknown } };

/** One request and one reply per exchange with the same persistent session.
 * The adapter owns transport, framing, lifetime and failure handling.
 */
export type SessionExchange = (request: string) => Promise<string>;

/** Serializes calls from UI controllers, preserving submission order.
 * No document cache or optimistic mutation. A rejected core command is an
 * ordinary error reply; a transport/protocol failure rejects the request.
 * Never retries an edit automatically: the caller must reconcile a snapshot.
 */
export class MusicalSession {
  private readonly exchange: SessionExchange;
  private tail: Promise<void> = Promise.resolve();

  constructor(exchange: SessionExchange) {
    this.exchange = exchange;
  }

  execute(command: SessionCommand): Promise<SessionReply> {
    // Capture the immutable request at submission rather than when dequeued.
    const request = JSON.stringify(command);
    const expected = command.command === "catalog" ? "catalog" :
      command.command === "snapshot" ? "snapshot" : "applied";
    const next = this.tail.then(async () => {
      const reply: unknown = JSON.parse(await this.exchange(request));
      if (!reply || typeof reply !== "object" || !("status" in reply)) {
        throw new Error("Invalid session reply");
      }
      if (reply.status === "error") {
        if (!("error" in reply) || !reply.error || typeof reply.error !== "object" ||
          !("code" in reply.error) || typeof reply.error.code !== "string") {
          throw new Error("Invalid session error");
        }
      } else if (reply.status !== expected ||
        (reply.status === "catalog" && (!("nodes" in reply) || !Array.isArray(reply.nodes))) ||
        (reply.status === "snapshot" && (!("patch" in reply) || !reply.patch || typeof reply.patch !== "object")) ||
        (reply.status === "applied" && (!("changed" in reply) || typeof reply.changed !== "boolean"))) {
        throw new Error("Unexpected session reply");
      }
      // The embedded/CLI core owns the nested wire schema. Envelope checks
      // catch transport mismatches without duplicating musical validation.
      return reply as SessionReply;
    });
    this.tail = next.then(() => undefined, () => undefined);
    return next;
  }
}
