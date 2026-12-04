/** Camera owns visual coordinates only. All input is in viewport CSS pixels.
 * Mutate on input; scene applies the latest transform once per animation frame.
 */
export class Camera {
  x = 0;
  y = 0;
  scale = 1;

  fit(width: number, height: number, worldWidth: number, worldHeight: number): void {
    this.scale = Math.max(0.01, Math.min(1,
      (width - 24) / worldWidth,
      (height - 24) / worldHeight));
    this.x = (width - worldWidth * this.scale) / 2;
    this.y = (height - worldHeight * this.scale) / 2;
  }

  pan(dx: number, dy: number): void {
    this.x += dx;
    this.y += dy;
  }

  /** Preserve the world point beneath the old anchor at the new anchor.
   * For wheel zoom the two anchors are identical; pinch also pans.
   */
  zoom(oldX: number, oldY: number, newX: number, newY: number, factor: number): void {
    const next = Math.max(0.01, Math.min(3, this.scale * factor));
    const ratio = next / this.scale;
    this.x = newX - (oldX - this.x) * ratio;
    this.y = newY - (oldY - this.y) * ratio;
    this.scale = next;
  }
}

interface Contact {
  readonly id: number;
  x: number;
  y: number;
}

/** One or two captured contacts. No allocations on pointer movement.
 * Removing either contact leaves the remaining contact ready to pan.
 */
export class CameraGesture {
  private first: Contact | null = null;
  private second: Contact | null = null;

  private readonly camera: Camera;

  constructor(camera: Camera) {
    this.camera = camera;
  }

  get active(): boolean {
    return this.first !== null;
  }

  down(id: number, x: number, y: number): boolean {
    if (this.first?.id === id || this.second?.id === id) return false;
    if (!this.first) this.first = { id, x, y };
    else if (!this.second) this.second = { id, x, y };
    else return false;
    return true;
  }

  move(id: number, x: number, y: number): boolean {
    const contact = this.first?.id === id ? this.first :
      this.second?.id === id ? this.second : null;
    if (!contact) return false;
    const other = contact === this.first ? this.second : this.first;
    if (other) {
      const oldDistance = Math.hypot(contact.x - other.x, contact.y - other.y);
      const newDistance = Math.hypot(x - other.x, y - other.y);
      this.camera.zoom(
        (contact.x + other.x) / 2,
        (contact.y + other.y) / 2,
        (x + other.x) / 2,
        (y + other.y) / 2,
        oldDistance > 1 ? Math.max(1, newDistance) / oldDistance : 1,
      );
    } else {
      this.camera.pan(x - contact.x, y - contact.y);
    }
    contact.x = x;
    contact.y = y;
    return true;
  }

  up(id: number): void {
    if (this.first?.id === id) {
      this.first = this.second;
      this.second = null;
    } else if (this.second?.id === id) {
      this.second = null;
    }
  }

  reset(): void {
    this.first = this.second = null;
  }
}
