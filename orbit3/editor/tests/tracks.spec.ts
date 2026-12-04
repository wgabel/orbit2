import { expect, test } from "@playwright/test";
import { TrackIndex, TRACK_SPACING } from "../src/tracks";
import { ObstacleIndex, routeAroundObstacles } from "../src/obstacle-routing";
import { RouteCache } from "../src/route-cache";
import { createWorkload, NODE_WIDTH, NODE_HEIGHT } from "../src/workload";

test("track index counts only projected nearby parallel overlap", () => {
  const tracks = new TrackIndex();
  tracks.reserve([-100, -2, 100, -2]);
  expect(tracks.conflictLength([0, -2, 200, -2])).toBe(100);
  expect(tracks.conflictLength([0, 1, 200, 1])).toBe(100);
  expect(tracks.conflictLength([0, -2 + TRACK_SPACING, 200, -2 + TRACK_SPACING])).toBe(0);
  expect(tracks.conflictLength([100, -2, 200, -2])).toBe(0);
  expect(tracks.conflictLength([0, -10, 0, 10])).toBe(0);
  tracks.reserve([10, -100, 10, 100]);
  expect(tracks.conflictLength([12, -50, 12, 50])).toBe(100);
});

test("occupied middle lane is avoided without moving endpoints or reducing node clearance", () => {
  const from = { node: 0, x: 156, y: 32 }, to = { node: 1, x: 384, y: 156 };
  const index = new ObstacleIndex([
    { id: 0, left: 0, top: 0, right: 156, bottom: 96 },
    { id: 1, left: 384, top: 124, right: 540, bottom: 220 },
  ]);
  const baseline = routeAroundObstacles(index, from, to, 2);
  expect(baseline.kind).toBe("routed");
  if (baseline.kind !== "routed") return;
  const lane = baseline.points[2];
  const tracks = new TrackIndex();
  tracks.reserve([lane, 32, lane, 156]);
  expect(tracks.conflictLength(baseline.points)).toBe(124);
  const spaced = routeAroundObstacles(index, from, to, 2, tracks);
  expect(spaced.kind).toBe("routed");
  if (spaced.kind !== "routed") return;
  expect(spaced.points.slice(0, 2)).toEqual([156, 32]);
  expect(spaced.points.slice(-2)).toEqual([384, 156]);
  expect(tracks.conflictLength(spaced.points)).toBe(0);
  expect(Math.abs(spaced.points[2] - lane)).toBeGreaterThanOrEqual(TRACK_SPACING);
  // Middle legs remain outside the expanded node bodies.
  for (let i = 4; i < spaced.points.length - 2; i += 2) {
    expect(index.blocked(spaced.points[i - 2], spaced.points[i - 1], spaced.points[i], spaced.points[i + 1])).toBe(false);
  }
  expect(routeAroundObstacles(index, from, to, 2, tracks)).toEqual(spaced);
});

test("spacing quality on both synthetic workloads", () => {
  for (const kind of ["dynamic", "static"] as const) {
    const workload = createWorkload(kind);
    const index = new ObstacleIndex(workload.positions.map((p, id) => ({
      id, left: p.x, top: p.y, right: p.x + NODE_WIDTH, bottom: p.y + NODE_HEIGHT,
    })));
    const tracks = new TrackIndex();
    let baselineConflict = 0, baselineRouted = 0;
    for (let id = 0; id < workload.edges.length; id++) {
      const edge = workload.edges[id];
      const a = workload.positions[edge.from], b = workload.positions[edge.to];
      const result = routeAroundObstacles(index, { node: edge.from, x: a.x + NODE_WIDTH, y: a.y + 32 },
        { node: edge.to, x: b.x, y: b.y + 32 }, id);
      if (result.kind === "routed") {
        baselineRouted++;
        baselineConflict += tracks.conflictLength(result.points);
        tracks.reserve(result.points);
      }
    }
    const cache = new RouteCache();
    const snapshot = { revision: 1, positions: workload.positions, edges: workload.edges };
    const spaced = cache.update(snapshot);
    const routed = spaced.changes.filter(entry => entry.result?.kind === "routed").length;
    console.log("Parallel track diagnostic:", JSON.stringify({
      workload: kind, cables: workload.edges.length, baselineRouted, routed,
      baselineConflict, spacedConflict: spaced.trackConflictLength, workerMs: spaced.elapsedMs,
    }));
    expect(routed).toBe(baselineRouted);
    expect(spaced.trackConflictLength).toBeLessThanOrEqual(baselineConflict);
    const unchanged = cache.update({ ...snapshot, revision: 2 });
    expect(unchanged.searched).toBe(0);
    expect(unchanged.reused).toBe(workload.edges.length);
    expect(unchanged.trackConflictLength).toBe(spaced.trackConflictLength);
  }
});
