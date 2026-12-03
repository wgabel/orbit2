import { Container, Graphics, Sprite, Texture } from "pixi.js";
import { NODE_HEIGHT, NODE_WIDTH, type Workload } from "./workload";

interface NodeVisual {
  readonly root: Container;
  readonly index: number;
  readonly indicators: readonly Sprite[];
}

interface EdgeBatch {
  readonly graphics: Graphics;
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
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
export class Scene {
  readonly root = new Container();
  private readonly nodes: NodeVisual[] = [];
  private readonly batches: EdgeBatch[] = [];
  private readonly visible: NodeVisual[] = [];
  private visibleIndicators = 0;

  constructor(readonly workload: Workload) {
    // Prebuild bounded batches so whole offscreen cable regions can be skipped.
    for (let start = 0; start < workload.edges.length; start += 32) {
      const graphics = new Graphics();
      let left = Infinity;
      let top = Infinity;
      let right = -Infinity;
      let bottom = -Infinity;
      for (let i = start; i < Math.min(start + 32, workload.edges.length); i++) {
        const edge = workload.edges[i];
        const a = workload.positions[edge.from];
        const b = workload.positions[edge.to];
        const x1 = a.x + NODE_WIDTH;
        const y1 = a.y + 32;
        const x2 = b.x;
        const y2 = b.y + 32;
        const offset = Math.min(64, Math.abs(x2 - x1) / 2);
        graphics.moveTo(x1, y1).bezierCurveTo(x1 + offset, y1, x2 - offset, y2, x2, y2);
        left = Math.min(left, x1, x2 - offset);
        right = Math.max(right, x1 + offset, x2);
        top = Math.min(top, y1, y2);
        bottom = Math.max(bottom, y1, y2);
      }
      graphics.stroke({ width: 2, color: 0x6889ad, alpha: 0.7 });
      this.root.addChild(graphics);
      this.batches.push({ graphics, left, top, right, bottom });
    }
    const bodies = new Container();
    this.root.addChild(bodies);
    for (const point of workload.positions) {
      const root = new Container();
      root.position.set(point.x, point.y);
      root.addChild(rect(0, 0, NODE_WIDTH, NODE_HEIGHT, 0x40536d));
      root.addChild(rect(1, 1, NODE_WIDTH - 2, NODE_HEIGHT - 2, 0x243244));
      root.addChild(rect(1, 1, NODE_WIDTH - 2, 16, 0x385171));
      root.addChild(rect(-3, 29, 6, 6, 0x8db6de), rect(NODE_WIDTH - 3, 29, 6, 6, 0x8db6de));
      const indicators: Sprite[] = [];
      for (let i = 0; i < 4; i++) {
        root.addChild(rect(12, 24 + i * 16, 132, 8, 0x151f2c));
        const marker = rect(12, 24 + i * 16, 66, 8, 0x59bd9b);
        root.addChild(marker);
        if (workload.dynamic) indicators.push(marker);
      }
      this.nodes.push({ root, index: this.nodes.length, indicators });
      bodies.addChild(root);
    }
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
    for (const node of this.nodes) {
      const { x, y } = node.root;
      node.root.visible = x + NODE_WIDTH + 4 >= left && x - 4 <= right &&
        y + NODE_HEIGHT >= top && y <= bottom;
      if (node.root.visible) {
        this.visible.push(node);
        this.visibleIndicators += node.indicators.length;
      }
    }
    for (const batch of this.batches) {
      batch.graphics.visible = batch.right + 2 >= left && batch.left - 2 <= right &&
        batch.bottom + 2 >= top && batch.top - 2 <= bottom;
    }
  }

  /** Called by the central scheduler at most 30 Hz; no per-node timers. */
  updateIndicators(seconds: number): void {
    for (const node of this.visible) {
      let i = node.index * 4;
      for (const marker of node.indicators) {
        marker.width = 4 + 128 * (0.5 + 0.5 * Math.sin(seconds * 3 + i * 0.17));
        i++;
      }
    }
  }

  get visibleNodeCount(): number {
    return this.visible.length;
  }

  get visibleControlCount(): number {
    return this.visibleIndicators;
  }

  destroy(): void {
    this.root.destroy({ children: true });
  }
}
