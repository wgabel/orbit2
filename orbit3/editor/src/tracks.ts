/** Minimum preferred centerline separation in world units. Crossing
 * perpendicular lines is permitted; shared ports may force overlap.
 */
export const TRACK_SPACING = 4;
interface Track {
  readonly coordinate: number;
  readonly start: number;
  readonly end: number;
}

/** Worker-local spatial index of parallel occupied intervals. A segment is
 * stored once, by orientation and perpendicular coordinate bucket; long
 * segments do not enumerate every crossed cell. Rebuild on committed edits
 * by reserving retained routes before searching changed routes.
 */
export class TrackIndex {
  private readonly horizontal = new Map<number, Track[]>();
  private readonly vertical = new Map<number, Track[]>();

  reserve(points: readonly number[]): void {
    for (let i = 2; i < points.length; i += 2) {
      const x1 = points[i - 2], y1 = points[i - 1], x2 = points[i], y2 = points[i + 1];
      if (x1 === x2 && y1 === y2) continue;
      const horizontal = y1 === y2;
      if (!horizontal && x1 !== x2) throw new Error("Non-orthogonal track");
      const coordinate = horizontal ? y1 : x1;
      const a = horizontal ? x1 : y1, b = horizontal ? x2 : y2;
      const track = { coordinate, start: Math.min(a, b), end: Math.max(a, b) };
      const buckets = horizontal ? this.horizontal : this.vertical;
      const key = Math.floor(coordinate / TRACK_SPACING);
      const bucket = buckets.get(key);
      if (bucket) bucket.push(track);
      else buckets.set(key, [track]);
    }
  }

  /** Sum of projected overlap lengths with existing tracks closer than the
   * preferred separation. Pairwise length, not unique physical distance;
   * perpendicular crossings, endpoint-only contact and exact spacing cost 0.
   * Candidate routes are never reserved until the search has chosen one.
   */
  conflictLength(points: readonly number[]): number {
    let length = 0;
    for (let i = 2; i < points.length; i += 2) {
      const x1 = points[i - 2], y1 = points[i - 1], x2 = points[i], y2 = points[i + 1];
      if (x1 === x2 && y1 === y2) continue;
      const horizontal = y1 === y2;
      if (!horizontal && x1 !== x2) throw new Error("Non-orthogonal track");
      const coordinate = horizontal ? y1 : x1;
      const a = horizontal ? x1 : y1, b = horizontal ? x2 : y2;
      const start = Math.min(a, b), end = Math.max(a, b);
      const buckets = horizontal ? this.horizontal : this.vertical;
      const key = Math.floor(coordinate / TRACK_SPACING);
      for (let k = key - 1; k <= key + 1; k++) {
        const bucket = buckets.get(k);
        if (!bucket) continue;
        for (const track of bucket) {
          if (Math.abs(track.coordinate - coordinate) >= TRACK_SPACING) continue;
          length += Math.max(0, Math.min(end, track.end) - Math.max(start, track.start));
        }
      }
    }
    return length;
  }
}
