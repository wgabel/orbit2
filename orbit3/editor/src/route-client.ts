import type { RouteSnapshot, RouteReply } from "./route-cache";

/** Scene-owned mailbox: one in-flight request plus latest committed snapshot.
 * Revision is invalidated immediately on local preview changes. No queue of
 * obsolete layouts, no application of results in worker callbacks.
 */
export class RouteClient {
  private worker: Worker | null = null;
  private active = false;
  private revision = 0;
  private queued: RouteSnapshot | null = null;
  private reply: RouteReply | null = null;
  failed = false;

  constructor() {
    try {
      this.worker = new Worker(new URL("./route.worker.ts", import.meta.url), { type: "module" });
      this.worker.onmessage = (event: MessageEvent<RouteReply>) => {
        this.active = false;
        if (event.data.revision === this.revision) this.reply = event.data;
        this.dispatch();
      };
      this.worker.onerror = () => this.fail();
      this.worker.onmessageerror = () => this.fail();
    } catch { this.fail(); }
  }

  invalidate(): void {
    this.revision++;
    this.queued = null;
    this.reply = null;
  }

  request(positions: RouteSnapshot["positions"], edges: RouteSnapshot["edges"]): void {
    if (this.failed) return;
    this.invalidate();
    this.queued = { revision: this.revision, positions: positions.map(p => ({ ...p })),
      edges: edges.map(e => e && ({ ...e })) };
    this.dispatch();
  }

  take(): RouteReply | null {
    const result = this.reply;
    this.reply = null;
    return result;
  }

  private dispatch(): void {
    if (this.active || !this.queued || !this.worker) return;
    const snapshot = this.queued;
    this.queued = null;
    this.active = true;
    try { this.worker.postMessage(snapshot); } catch { this.fail(); }
  }

  private fail(): void {
    this.failed = true;
    this.destroy();
  }

  destroy(): void {
    this.worker?.terminate();
    this.worker = null;
    this.queued = null;
    this.reply = null;
    this.active = false;
  }
}
