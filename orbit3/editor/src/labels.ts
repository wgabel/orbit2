import { Container, Rectangle, Sprite, Texture } from "pixi.js";

/** A scene-owned atlas of fixed text glyphs. Rasterize once at construction.
 * Sprites borrow these textures; destroy the atlas only after its sprites.
 * No per-node canvas, text layout or rasterization on telemetry ticks.
 */
export class LabelAtlas {
  private readonly glyphs = new Map<string, Texture>();
  private readonly source: Texture;

  constructor() {
    const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-% ";
    const canvas = document.createElement("canvas");
    const cellWidth = 24;
    const cellHeight = 32;
    const columns = 8;
    canvas.width = columns * cellWidth;
    canvas.height = Math.ceil(alphabet.length / columns) * cellHeight;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("Cannot create label atlas");
    context.font = "24px monospace";
    context.textBaseline = "middle";
    context.textAlign = "center";
    context.fillStyle = "#ffffff";
    for (let i = 0; i < alphabet.length; i++) {
      context.fillText(alphabet[i],
        (i % columns + 0.5) * cellWidth, (Math.floor(i / columns) + 0.5) * cellHeight);
    }
    this.source = Texture.from(canvas);
    for (let i = 0; i < alphabet.length; i++) {
      this.glyphs.set(alphabet[i], new Texture({
        source: this.source.source,
        frame: new Rectangle((i % columns) * cellWidth, Math.floor(i / columns) * cellHeight,
          cellWidth, cellHeight),
      }));
    }
  }

  texture(character: string): Texture {
    return this.glyphs.get(character) ?? this.glyphs.get(" ")!;
  }

  destroy(): void {
    for (const texture of this.glyphs.values()) texture.destroy(false);
    this.glyphs.clear();
    this.source.destroy(true);
  }
}

/** Fixed-width label, with preallocated sprites. Updates only changed glyphs. */
export class CachedLabel {
  readonly root = new Container();
  private readonly sprites: Sprite[] = [];
  private readonly atlas: LabelAtlas;
  private value = "";

  constructor(atlas: LabelAtlas, value: string, x: number, y: number, height: number) {
    this.atlas = atlas;
    this.root.position.set(x, y);
    const width = height * 0.75;
    for (let i = 0; i < value.length; i++) {
      const sprite = new Sprite(atlas.texture(value[i]));
      sprite.position.set(i * width, 0);
      sprite.width = width;
      sprite.height = height;
      this.sprites.push(sprite);
      this.root.addChild(sprite);
    }
    this.value = value;
  }

  setText(value: string): void {
    if (value === this.value) return;
    if (value.length !== this.sprites.length) throw new Error("Label width cannot change");
    for (let i = 0; i < value.length; i++) {
      if (value[i] !== this.value[i]) this.sprites[i].texture = this.atlas.texture(value[i]);
    }
    this.value = value;
  }
}
