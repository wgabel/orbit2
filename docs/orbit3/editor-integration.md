# Editor integration (O3-11)

PR #327 passed all four applicable workflows. The GPU prototype currently has a fixed 156 × 96 node body, four synthetic controls and at most one input/output per node. Preserve the renderer, shared glyph atlas, central frame scheduler, camera/gestures, connection controller, nonmodal overlay, cable batches and routing worker. Do not fork a second canvas or import Orbit 2 UI architecture.

## Shared session boundary (O3-11a)

Rust Session remains the sole authoritative document and history owner. Catalog is a read-only session query returning the existing core NodeSpec list, including feature-dependent kinds, typed ports, modulation flags, parameter limits and defaults. Session::execute_json accepts a complete request and emits one complete response, delegates to the existing typed command handler, preserves structured invalid-request errors and performs no IO. CLI newline framing and embedded transports use the same boundary. This operation allocates and belongs to the serialized application owner, never the audio callback.

The TypeScript MusicalSession client defines the wire shapes, treats node kinds as catalog-provided strings, queues requests in submission order and checks reply envelopes. It holds no patch, history, duplicated musical validator, renderer objects or DSP state. Errors from the core are returned as structured replies. Transport and protocol errors reject the request; an edit is never automatically retried because its execution may be uncertain. The host owns the persistent session and must reconcile the snapshot after an uncertain failure. No actual platform adapter or live canvas changes yet. Tests cover CLI catalog consistency, ordered exchange and error behavior; the TypeScript tests use a controlled transport, not a running native engine.

## Next slices

- Multi-port visual identities: extend the existing scene, hit testing, cable slots, worker inputs and source-trunk grouping with actual node/port identity and catalog-driven static controls. Preserve benchmark workloads, measure affected gesture/render paths, do not add a per-control DOM tree.
- Embedded transport and authoritative editing: one session per document; connect via platform adapter, project accepted snapshots and edits, keep visual layout separate, use shared overlay/actions. No simulated validation or process-per-edit. Reject and reconcile failed edits; atomic occupied-input replacement via the existing disconnect/connect batch, one undo.
- Live control and demand-driven telemetry: reuse the existing scheduler, local gesture previews and prepared parameter targets. Bound update rate, keep displayed base values distinct from modulation, subscribe only visible expanded controls. Define allocation, lifecycle and actual timing checks before implementation. Browser audio worklet/native audio integration follows platform milestones.
