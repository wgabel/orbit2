export interface Measurement {
  readonly frames: number;
  readonly fps: number;
  readonly p95FrameMs: number;
  readonly maxFrameMs: number;
  readonly p95CpuMs: number;
  readonly maxCpuMs: number;
}

const CAPACITY = 8192;

/** Bounded timing storage. Frame gaps include display scheduling; CPU time
 * measures synchronous update/submission, not GPU completion.
 */
export class FrameMeasurement {
  private readonly gaps = new Float64Array(CAPACITY);
  private readonly cpu = new Float64Array(CAPACITY);
  private count = 0;
  private first = 0;
  private previous = 0;

  record(timestamp: number, cpuMs: number): void {
    if (this.previous !== 0 && this.count < CAPACITY) {
      this.gaps[this.count] = timestamp - this.previous;
      this.cpu[this.count] = cpuMs;
      this.count++;
    } else if (this.previous === 0) {
      this.first = timestamp;
    }
    this.previous = timestamp;
  }

  finish(): Measurement {
    const count = this.count;
    const gaps = this.gaps.slice(0, count).sort();
    const cpu = this.cpu.slice(0, count).sort();
    const p95 = Math.max(0, Math.ceil(count * 0.95) - 1);
    return {
      frames: count,
      fps: count ? count * 1000 / (this.previous - this.first) : 0,
      p95FrameMs: gaps[p95] ?? 0,
      maxFrameMs: gaps[count - 1] ?? 0,
      p95CpuMs: cpu[p95] ?? 0,
      maxCpuMs: cpu[count - 1] ?? 0,
    };
  }
}
