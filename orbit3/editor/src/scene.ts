import { Container, Graphics, Sprite, Texture } from "pixi.js";
import { controlTop, nodeWidth, nodeHeight, portY, portIndexAt, type MusicalControl, type Workload } from "./workload";
import { CachedLabel, LabelAtlas } from "./labels";
import { CableSlots } from "./cables";
import type { ConnectionSource } from "./connection";
import { CableRouter, type CableStyle } from "./routing";
import { RouteClient } from "./route-client";
import type { RouteResult } from "./obstacle-routing";
import { BatchTrunks } from "./trunks";

export type DetailMode = "stress" | "adaptive";
const CONTROL_SCALE = 0.35;
const TEXT_SCALE = 0.8;
const PERCENT_LABELS = Array.from({ length: 101 }, (_, i) => String(i).padStart(3, "0") + "%");
const MUSICAL_VALUE_WIDTH = 12;

/** Fixed-size atlas text; only the numeric glyphs change during gestures. */
function musicalValueText(value: number): string {
  const ordinary = Number(value.toPrecision(6)).toString().toUpperCase().replace("E+", "E");
  return (ordinary.length <= MUSICAL_VALUE_WIDTH ? ordinary :
    value.toExponential(5).toUpperCase().replace("E+", "E")).padStart(MUSICAL_VALUE_WIDTH);
}

function musicalBase(parameter: MusicalControl): number {
  return parameter.max > parameter.min ?
    Math.max(0, Math.min(1, (parameter.value - parameter.min) / (parameter.max - parameter.min))) : 0;
}

interface NodeVisual {
  readonly root: Container;
  readonly inputPorts: readonly Sprite[];
  readonly labelCount: number;
  readonly index: number;
  readonly indicators: readonly Sprite[];
  readonly markers: readonly Sprite[];
  readonly manual: Float32Array;
  readonly controls: Container;
  readonly labels: Container | null;
  readonly values: readonly CachedLabel[];
}

interface EdgeBatch {
  readonly graphics: Graphics;
  readonly start: number;
  sharedPrefixSavings: number;
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** Uses shared white texture. Geometry is created once, not rebuilt on ticks. */
function rect(
  x: number,
  y: number,
  width: number,
  height: number,
  tint: number,
): Sprite {
  const sprite = new Sprite(Texture.WHITE);
  sprite.position.set(x, y);
  sprite.width = width;
  sprite.height = height;
  sprite.tint = tint;
  return sprite;
}

/** Owns all disposable display objects; shared textures remain Pixi-owned.
 * UI thread only. Camera changes update culling; telemetry touches visible
 * indicator sprites only, without modifying node bodies or cable geometry.
 */
export type EditTarget = { node: number; kind: "node"; x: number; y: number } |
  { node: number; kind: "control"; row: number; value: number | null } |
  { node: number; kind: "cable"; from: number; fromPort?: number; existing: number | null };

/** Projection-local input endpoint. No musical document mutation. */
export interface InputEndpoint { readonly node: number; readonly port: number }

export class Scene {
  readonly root = new Container();
  private readonly nodes: NodeVisual[] = [];
  private readonly batches: EdgeBatch[] = [];
  private readonly positions: { x: number; y: number; width?: number; height?: number }[];
  private readonly cables: CableSlots;
  private readonly dirtyBatches = new Set<number>();
  private readonly cableLayer = new Container();
  private readonly router: CableRouter;
  private readonly routeClient: RouteClient | null;
  private readonly routes = new Map<number, RouteResult>();
  private readonly batchTrunks: BatchTrunks | null;
  private readonly crossingGaps = new Map<number, readonly number[]>();
  private crossingGapCount = 0;
  private sharedTrunkCount = 0;
  private sharedTrunkSavings = 0;
  private readonly pendingRouteBatches = new Set<number>();
  private awaitingRoutes = false;
  private searchedRoutes = 0;
  private reusedRoutes = 0;
  private workerRouteMs = 0;
  private unrouted = 0;
  private trackConflictLength = 0;
  private routeBuildMs = 0;
  private routeBuildCount = 0;
  private readonly preview = new Graphics();
  private topologyUpdates = 0;
  private previewUpdates = 0;
  private rebuiltBatches = 0;
  private nodeUpdates = 0;
  private controlUpdates = 0;
  private readonly visible: NodeVisual[] = [];
  private readonly dirtyMusicalLabels = new Set<number>();
  private visibleIndicators = 0;
  private visibleLabels = 0;
  private readonly atlas: LabelAtlas | null;
  private controlsShown = true;
  private labelsShown = false;
  private connectionSource: ConnectionSource | null = null;

  constructor(readonly workload: Workload, readonly detail: DetailMode = "stress",
    readonly cableStyle: CableStyle = "bezier") {
    this.router = new CableRouter(cableStyle);
    this.routeClient = cableStyle === "obstacle" || cableStyle === "obstacle-trunks" ? new RouteClient() : null;
    this.batchTrunks = cableStyle === "obstacle-trunks" ? new BatchTrunks() : null;
    this.atlas = detail === "adaptive" || workload.musical ? new LabelAtlas() : null;
    this.positions = workload.positions.map(p => ({ ...p }));
    this.cables = new CableSlots(workload.ports, workload.edges);
    this.root.addChild(this.cableLayer);
    this.preview.visible = false;
    // Prebuild bounded batches so whole offscreen cable regions can be skipped.
    for (let start = 0; start < workload.edges.length; start += 32) {
      this.addBatch(start);
    }
    this.root.addChild(this.preview);
    const bodies = new Container();
    this.root.addChild(bodies);
    for (const point of workload.positions) {
      const root = new Container();
      root.position.set(point.x, point.y);
      const index = this.nodes.length;
      const musical = workload.musical?.[index];
      const width = nodeWidth(point), height = nodeHeight(point);
      root.addChild(rect(0, 0, width, height, 0x40536d));
      root.addChild(rect(1, 1, width - 2, height - 2, 0x243244));
      root.addChild(rect(1, 1, width - 2, 16, 0x385171));
      const inputs = workload.ports[index].inputs;
      const outputs = workload.ports[index].outputs;
      const inputPorts = inputs.map((port, i) => rect(-3, portY(i) - 3, 6, 6,
        musical && (port.signal === "control" || port.cardinality === "multiple") ? 0x59bd9b : 0x8db6de));
      root.addChild(...inputPorts, ...outputs.map((signal, i) =>
        rect(width - 3, portY(i) - 3, 6, 6, signal === "control" ? 0x59bd9b : 0x8db6de)));
      const indicators: Sprite[] = [];
      const markers: Sprite[] = [];
      const rows = musical?.controls.length ?? 4;
      const manual = new Float32Array(rows).fill(NaN);
      const controls = new Container();
      const labels = this.atlas ? new Container() : null;
      const values: CachedLabel[] = [];
      let labelCount = 0;
      const addLabel = (text: string, x: number, y: number, size: number): void => {
        if (!this.atlas || !labels) return;
        labels.addChild(new CachedLabel(this.atlas, text.toUpperCase().replaceAll("_", " "), x, y, size).root);
        labelCount++;
      };
      if (musical) {
        musical.inputs.forEach((name, i) => addLabel(name, 8, portY(i) - 5, 10));
        musical.outputs.forEach((name, i) => addLabel(name, width - 8 - name.length * 7.5, portY(i) - 5, 10));
      }
      for (let i = 0; i < rows; i++) {
        const parameter = musical?.controls[i];
        const barWidth = musical ? width - 24 : this.atlas ? 76 : 132;
        const top = musical ? controlTop(musical) + i * 28 : 24 + i * 16;
        const normalized = parameter ? musicalBase(parameter) : 0.5;
        const barY = musical ? top + 14 : top;
        controls.addChild(rect(12, barY, barWidth, 8, 0x151f2c));
        const marker = rect(12, barY, musical ? barWidth * normalized : this.atlas ? 40 : barWidth / 2, 8, 0x59bd9b);
        controls.addChild(marker);
        markers.push(marker);
        if (workload.dynamic) indicators.push(marker);
        if (this.atlas && labels) {
          if (parameter) {
            addLabel(parameter.id, 12, top, 10);
            const value = new CachedLabel(this.atlas, musicalValueText(parameter.value),
              width - 12 - MUSICAL_VALUE_WIDTH * 7.5, top, 10);
            values.push(value);
            labels.addChild(value.root);
            labelCount++;
          } else {
            const value = new CachedLabel(this.atlas, "050%", 96, 22 + i * 16, 12);
            values.push(value);
            labels.addChild(value.root);
            labelCount++;
          }
        }
      }
      root.addChild(controls);
      if (this.atlas && labels) {
        addLabel(musical ? (musical.kind + " " + musical.id).slice(0, 23) :
          "NODE " + String(index + 1).padStart(4, "0"), 5, 2, 13);
        root.addChild(labels);
      }
      this.nodes.push({ root, inputPorts, labelCount, index, indicators, markers, manual, controls, labels, values });
      bodies.addChild(root);
    }
    this.commitLayout();
  }

  /** Cull in world coordinates after camera/viewport changes only. */
  updateVisibility(width: number, height: number): void {
    const scale = this.root.scale.x;
    const left = -this.root.x / scale;
    const top = -this.root.y / scale;
    const right = left + width / scale;
    const bottom = top + height / scale;
    this.visible.length = 0;
    this.visibleIndicators = 0;
    this.visibleLabels = 0;
    this.controlsShown = this.detail === "stress" || scale >= CONTROL_SCALE;
    this.labelsShown = (this.detail === "adaptive" || Boolean(this.workload.musical)) && scale >= TEXT_SCALE;
    for (const node of this.nodes) {
      const { x, y } = node.root;
      const point = this.positions[node.index];
      node.root.visible = x + nodeWidth(point) + 4 >= left && x - 4 <= right &&
        y + nodeHeight(point) >= top && y <= bottom;
      if (node.root.visible) {
        node.controls.visible = this.controlsShown;
        if (node.labels) node.labels.visible = this.labelsShown;
        this.visible.push(node);
        if (this.controlsShown) {
          for (let i = 0; i < node.indicators.length; i++) {
            if (Number.isNaN(node.manual[i])) this.visibleIndicators++;
          }
        }
        if (this.labelsShown) this.visibleLabels += node.labelCount;
      }
    }
    this.refreshInputHighlights();
    for (const batch of this.batches) {
      batch.graphics.visible = batch.right + 2 >= left && batch.left - 2 <= right &&
        batch.bottom + 2 >= top && batch.top - 2 <= bottom;
    }
  }

  /** Called by the central scheduler at most 30 Hz; no per-node timers. */
  updateIndicators(seconds: number): void {
    if (!this.controlsShown) return;
    const range = this.detail === "stress" ? 128 : 72;
    for (const node of this.visible) {
      let i = node.index * 4;
      for (let row = 0; row < node.indicators.length; row++, i++) {
        if (Number.isNaN(node.manual[row])) {
          node.indicators[row].width = 4 + range * (0.5 + 0.5 * Math.sin(seconds * 3 + i * 0.17));
        }
      }
    }
  }

  /** Numeric display snapshots at 10 Hz; no hidden label updates.
   * Values track the current marker widths, not another oscillator.
   */
  updateLabels(): boolean {
    if (!this.labelsShown) return false;
    const musical = this.workload.musical;
    if (musical) {
      let changed = false;
      for (const index of this.dirtyMusicalLabels) {
        const node = this.nodes[index];
        if (!node.root.visible) continue;
        musical[index].controls.forEach((parameter, row) => {
          const normalized = node.manual[row];
          const value = Number.isNaN(normalized) ? parameter.value :
            parameter.min + normalized * (parameter.max - parameter.min);
          node.values[row].setText(musicalValueText(value));
        });
        this.dirtyMusicalLabels.delete(index);
        changed = true;
      }
      return changed;
    }
    if (!this.workload.dynamic) return false;
    for (const node of this.visible) {
      for (let i = 0; i < node.indicators.length; i++) {
        const percent = Math.round((node.indicators[i].width - 4) / 72 * 100);
        node.values[i].setText(PERCENT_LABELS[Math.max(0, Math.min(100, percent))]);
      }
    }
    return this.visible.length > 0;
  }

  /** Hit test once at press, in displayed world coordinates. No hit scans
   * during movement. Adaptive close zoom only; stress workload is unchanged.
   */
  hitEdit(x: number, y: number): EditTarget | null {
    if (this.detail !== "adaptive" || this.root.scale.x < TEXT_SCALE) return null;
    for (let i = this.visible.length - 1; i >= 0; i--) {
      const node = this.visible[i];
      const localX = x - node.root.x;
      const localY = y - node.root.y;
      const radius = 10 / this.root.scale.x;
      const ports = this.workload.ports[node.index];
      if (Math.abs(localX - nodeWidth(this.positions[node.index])) <= radius) {
        const fromPort = portIndexAt(localY, ports.outputs.length, radius);
        if (fromPort !== null) return { node: node.index, kind: "cable", from: node.index, fromPort, existing: null };
      }
      if (Math.abs(localX) <= radius) {
        const input = portIndexAt(localY, ports.inputs.length, radius);
        const existing = input === null ? null : this.cables.incoming(node.index, input);
        if (existing !== null) {
          const edge = this.cables.slots[existing]!;
          return { node: node.index, kind: "cable", from: edge.from, fromPort: edge.fromPort, existing };
        }
      }
      if (localX < 0 || localX > nodeWidth(this.positions[node.index]) || localY < 0 || localY > nodeHeight(this.positions[node.index])) continue;
      if (localY <= 17) return { node: node.index, kind: "node", x: node.root.x, y: node.root.y };
      const musical = this.workload.musical?.[node.index];
      const row = musical ? Math.floor((localY - controlTop(musical)) / 28) : Math.floor((localY - 19) / 16);
      const parameter = musical?.controls[row];
      const onControl = musical ? parameter !== undefined && parameter.max > parameter.min &&
        Math.abs(localY - controlTop(musical) - row * 28 - 18) <= 8 &&
        localX >= 8 && localX <= nodeWidth(this.positions[node.index]) - 8 :
        row >= 0 && row < 4 && localX >= 8 && localX <= 92;
      if (onControl) {
        const value = node.manual[row];
        return { node: node.index, kind: "control", row, value: Number.isNaN(value) ? null : value };
      }
      return null;
    }
    return null;
  }

  controlAt(node: number, worldX: number): number {
    const width = this.workload.musical ? nodeWidth(this.positions[node]) - 24 : 76;
    return Math.max(0, Math.min(1, (worldX - this.positions[node].x - 12) / width));
  }

  /** Local visual preview only. Call at most once per scheduled frame.
   * Rebuild bounded batches incident to this node, never unrelated batches.
   * Workload topology and original fit bounds remain unchanged.
   */
  moveNode(index: number, x: number, y: number): boolean {
    const point = this.positions[index];
    if (point.x === x && point.y === y) return false;
    point.x = x;
    point.y = y;
    this.nodes[index].root.position.set(x, y);
    this.dirtyBatches.clear();
    if (this.routeClient) {
      this.routeClient.invalidate();
      this.awaitingRoutes = true;
    }
    for (const id of this.cables.incident[index]) {
      this.routes.delete(id);
      this.crossingGaps.delete(id);
      this.dirtyBatches.add(Math.floor(id / 32));
    }
    for (const batch of this.dirtyBatches) this.refreshBatch(batch);
    this.nodeUpdates++;
    return true;
  }

  /** Apply a normalized local preview, or restore the original on null.
   * Slider geometry changes immediately; musical labels are coalesced by
   * the existing 10 Hz scheduler. No document, audio or telemetry mutation.
   */
  setControl(index: number, row: number, value: number | null): boolean {
    const node = this.nodes[index];
    const next = value === null ? NaN : Math.fround(value);
    if (Object.is(node.manual[row], next)) return false;
    if (this.workload.dynamic && node.root.visible && this.controlsShown) {
      this.visibleIndicators += Number(Number.isNaN(next)) - Number(Number.isNaN(node.manual[row]));
    }
    node.manual[row] = next;
    const parameter = this.workload.musical?.[index].controls[row];
    if (parameter) {
      node.markers[row].width = (nodeWidth(this.positions[index]) - 24) * (value ?? musicalBase(parameter));
      this.dirtyMusicalLabels.add(index);
    } else {
      const displayed = value ?? 0.5;
      node.markers[row].width = 4 + 72 * displayed;
      node.values[row].setText(PERCENT_LABELS[Math.round(displayed * 100)]);
    }
    this.controlUpdates++;
    return true;
  }

  get cableCount(): number { return this.cables.size; }

  /** A single transient line follows the pointer. No graph mutations until drop. */
  previewCable(from: number, x: number, y: number, fromPort = 0): void {
    const a = this.positions[from];
    this.preview.clear();
    this.router.draw(this.preview, a.x + nodeWidth(a), a.y + portY(fromPort), x, y);
    this.preview.stroke({ width: 3, color: 0x59bd9b });
    this.preview.visible = true;
    this.previewUpdates++;
  }

  highlightCable(id: number): void {
    const edge = this.cables.slots[id];
    if (!edge) return;
    const a = this.positions[edge.from];
    const b = this.positions[edge.to];
    this.preview.clear();
    this.drawCommitted(this.preview, id, a.x + nodeWidth(a), a.y + portY(edge.fromPort), b.x, b.y + portY(edge.toPort));
    this.preview.stroke({ width: 3, color: 0xf2bc68 });
    this.preview.visible = true;
  }

  clearPreview(): void {
    this.preview.visible = false;
  }

  /** Update existing port sprites only on source or visibility changes. */
  setConnectionSource(source: ConnectionSource | null): void {
    this.connectionSource = source;
    this.refreshInputHighlights();
  }

  private refreshInputHighlights(): void {
    const source = this.connectionSource;
    for (const node of this.visible) {
      for (let i = 0; i < node.inputPorts.length; i++) {
        const port = node.inputPorts[i];
        const compatible = source !== null && this.root.scale.x >= CONTROL_SCALE &&
          this.cables.canConnect(source.from, node.index, source.existing, source.fromPort ?? 0, i);
        const input = this.workload.ports[node.index].inputs[i];
        const baseTint = this.workload.musical && (input.signal === "control" || input.cardinality === "multiple") ? 0x59bd9b : 0x8db6de;
        port.tint = compatible ? 0x59bd9b : baseTint;
        port.width = port.height = compatible ? 10 : 6;
        port.position.set(compatible ? -5 : -3, portY(i) - (compatible ? 5 : 3));
      }
    }
  }

  inputAt(x: number, y: number): InputEndpoint | null {
    if (this.root.scale.x < CONTROL_SCALE) return null;
    const radius = 10 / this.root.scale.x;
    for (let i = this.visible.length - 1; i >= 0; i--) {
      const node = this.visible[i];
      if (Math.abs(x - node.root.x) > radius) continue;
      const port = portIndexAt(y - node.root.y, node.inputPorts.length, radius);
      if (port !== null) return { node: node.index, port };
    }
    return null;
  }

  connectCable(from: number, to: number, existing: number | null, fromPort = 0, toPort = 0): number | null {
    const change = this.cables.connect(from, to, existing, fromPort, toPort);
    if (!change) return null;
    // Invalidate every changed slot before any batch rebuild. Both branches
    // of a replacement are published together, with one worker snapshot.
    this.dirtyBatches.clear();
    this.routes.delete(change.id);
    this.crossingGaps.delete(change.id);
    this.dirtyBatches.add(Math.floor(change.id / 32));
    if (change.displaced !== null) {
      this.routes.delete(change.displaced);
      this.crossingGaps.delete(change.displaced);
      this.dirtyBatches.add(Math.floor(change.displaced / 32));
    }
    for (const batch of this.dirtyBatches) {
      if (batch === this.batches.length) {
        this.addBatch(batch * 32);
        this.rebuiltBatches++;
      } else this.refreshBatch(batch);
    }
    this.topologyUpdates++;
    this.commitLayout();
    return change.id;
  }

  removeCable(id: number): boolean {
    if (!this.cables.remove(id)) return false;
    this.routes.delete(id);
    this.crossingGaps.delete(id);
    this.refreshBatch(Math.floor(id / 32));
    this.topologyUpdates++;
    this.commitLayout();
    return true;
  }

  get editCounters() {
    return { nodeUpdates: this.nodeUpdates, controlUpdates: this.controlUpdates,
      rebuiltCableBatches: this.rebuiltBatches, topologyUpdates: this.topologyUpdates,
      cablePreviewUpdates: this.previewUpdates, routeBuildMs: this.routeBuildMs,
      routeBuildCount: this.routeBuildCount, searchedRoutes: this.searchedRoutes,
      reusedRoutes: this.reusedRoutes, workerRouteMs: this.workerRouteMs };
  }

  /** Request only committed layouts; drag previews never run obstacle search. */
  commitLayout(): void {
    if (!this.routeClient) return;
    this.awaitingRoutes = true;
    this.routeClient.request(this.positions, this.cables.slots);
  }

  get routingStatus(): string {
    if (!this.routeClient) return "inactive";
    if (this.routeClient.failed) return "failed";
    if (this.awaitingRoutes || this.pendingRouteBatches.size) return "pending";
    return this.unrouted ? "fallback" : "ready";
  }

  get unroutedCount(): number { return this.unrouted; }
  get parallelConflictLength(): number { return this.trackConflictLength; }
  get bridgeCount(): number { return this.crossingGapCount; }
  get trunkCount(): number { return this.sharedTrunkCount; }
  get trunkSavings(): number { return this.sharedTrunkSavings; }
  /** Actual omitted centerline length in published batches, not GPU timing. */
  get renderedTrunkSavings(): number {
    return this.batches.reduce((sum, batch) => sum + batch.sharedPrefixSavings, 0);
  }

  /** Consume worker replies on the existing scheduler. Compare path contents
   * (structured clone changes identity); publish at most two batches per tick.
   */
  applyRouteUpdates(): boolean {
    if (!this.routeClient) return false;
    const reply = this.routeClient.take();
    if (reply) {
      this.awaitingRoutes = false;
      this.searchedRoutes += reply.searched;
      this.reusedRoutes += reply.reused;
      this.workerRouteMs += reply.elapsedMs;
      this.trackConflictLength = reply.trackConflictLength;
      this.crossingGapCount = reply.crossingGapCount;
      this.sharedTrunkCount = reply.sharedTrunkCount;
      this.sharedTrunkSavings = reply.sharedTrunkSavings;
      this.unrouted = 0;
      for (const entry of reply.changes) {
        const previous = this.routes.get(entry.id);
        const next = entry.result;
        if (!next) continue;
        if (next.kind === "unrouted") this.unrouted++;
        const same = previous?.kind === next.kind && (next.kind === "unrouted" ||
          (previous.kind === "routed" && previous.points.length === next.points.length &&
            previous.points.every((v, i) => v === next.points[i])));
        const oldGaps = this.crossingGaps.get(entry.id);
        const sameGaps = (oldGaps?.length ?? 0) === entry.gaps.length &&
          entry.gaps.every((value, i) => value === oldGaps?.[i]);
        if (!same || !sameGaps) {
          this.routes.set(entry.id, next);
          this.crossingGaps.set(entry.id, entry.gaps);
          this.pendingRouteBatches.add(Math.floor(entry.id / 32));
        }
      }
    }
    let count = 0;
    for (const batch of this.pendingRouteBatches) {
      this.pendingRouteBatches.delete(batch);
      this.refreshBatch(batch);
      if (++count === 2) break;
    }
    return count > 0;
  }

  private drawCommitted(graphics: Graphics, id: number, x1: number, y1: number, x2: number, y2: number,
    startX?: number): void {
    const route = this.routes.get(id);
    if (route?.kind === "routed") this.router.drawVertices(graphics, route.points, route.points.length / 2, this.crossingGaps.get(id), startX);
    else this.router.draw(graphics, x1, y1, x2, y2, id);
  }

  private addBatch(start: number): void {
    const graphics = new Graphics();
    const batch = { graphics, start, sharedPrefixSavings: 0, left: 0, top: 0, right: 0, bottom: 0 };
    this.batches.push(batch);
    this.rebuildBatch(batch);
    this.cableLayer.addChild(graphics);
  }

  private refreshBatch(index: number): void {
    this.rebuildBatch(this.batches[index]);
    this.rebuiltBatches++;
  }

  private rebuildBatch(batch: EdgeBatch): void {
    const started = performance.now();
    const graphics = batch.graphics;
    graphics.clear();
    batch.sharedPrefixSavings = 0;
    this.batchTrunks?.prepare(this.cables.slots, this.routes, batch.start, batch.start + 32);
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
    // Same batched Graphics object, two stroke groups. Amber is an
    // unverified preview/fallback, never presented as a verified clear route.
    const groups = this.routeClient ? 2 : 1;
    for (let group = 0; group < groups; group++) {
      let drawn = false;
      for (let i = batch.start; i < Math.min(batch.start + 32, this.cables.slots.length); i++) {
        const edge = this.cables.slots[i];
        if (!edge) continue;
        const fallback = this.routeClient !== null && this.routes.get(i)?.kind !== "routed";
        if (Number(fallback) !== group) continue;
        const a = this.positions[edge.from];
        const b = this.positions[edge.to];
        const startX = this.batchTrunks?.startX(i, edge, this.routes);
        if (startX !== undefined) batch.sharedPrefixSavings += startX - (a.x + nodeWidth(a));
        this.drawCommitted(graphics, i, a.x + nodeWidth(a), a.y + portY(edge.fromPort), b.x, b.y + portY(edge.toPort), startX);
        left = Math.min(left, this.router.left);
        right = Math.max(right, this.router.right);
        top = Math.min(top, this.router.top);
        bottom = Math.max(bottom, this.router.bottom);
        this.routeBuildCount++;
        drawn = true;
      }
      if (drawn) graphics.stroke({ width: 2, color: group === 0 ? 0x6889ad : 0xe6a348, alpha: 0.7 });
    }
    batch.left = left;
    batch.top = top;
    batch.right = right;
    batch.bottom = bottom;
    this.routeBuildMs += performance.now() - started;
  }

  get visibleLabelCount(): number {
    return this.visibleLabels;
  }

  get visibleNodeCount(): number {
    return this.visible.length;
  }

  get visibleControlCount(): number {
    return this.visibleIndicators;
  }

  destroy(): void {
    this.routeClient?.destroy();
    this.root.destroy({ children: true });
    this.atlas?.destroy();
  }
}
