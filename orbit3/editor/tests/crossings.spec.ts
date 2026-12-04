import { expect, test } from "@playwright/test";
import { crossingLayout } from "../src/crossings";
import { CableRouter, type PathSink } from "../src/routing";
import { RouteCache } from "../src/route-cache";
import { createWorkload } from "../src/workload";
import type { RouteResult } from "../src/obstacle-routing";

function path(...points: number[]): RouteResult {
  return { kind: "routed", points, candidates: 1 };
}

test("crossing underpasses are deterministic, interior-only and deduplicated", () => {
  const routes = [
    path(0, 40, 100, 40),
    path(0, 40, 100, 40), // coincident horizontal: one gap, not two
    path(0, 44, 100, 44), // too close to the first gap
    path(0, 70, 100, 70),
    path(50, 0, 50, 100),
    path(0, 10, 0, 90), // horizontal endpoint
    path(0, 2, 100, 2), // vertical corner/endpoint
    null,
    { kind: "unrouted", candidates: 0 } as const,
  ];
  const result = crossingLayout(routes);
  expect(result.gaps.get(4)).toEqual([1, 40, 1, 70]);
  expect(result.gaps.size).toBe(1);
  expect(result.count).toBe(2);
  expect(crossingLayout(routes)).toEqual(result);
  expect(crossingLayout([path(0, 40, 100, 40, 100, 100, 50, 100, 50, 0)]).count).toBe(0);
  expect(crossingLayout([path(0, 40, 100, 40), path(50, 100, 50, 0)]).gaps.get(1)).toEqual([1, 40]);
});

test("shared path renderer splits vertical strokes in either direction and preserves corners", () => {
  const router = new CableRouter("obstacle");
  for (const [points, gaps, expected] of [
    [[0, 0, 50, 0, 50, 100, 100, 100], [2, 40, 2, 70], [
      ["L", 50, 37], ["M", 50, 43], ["L", 50, 67], ["M", 50, 73],
    ]],
    [[0, 100, 50, 100, 50, 0, 100, 0], [2, 70, 2, 40], [
      ["L", 50, 73], ["M", 50, 67], ["L", 50, 43], ["M", 50, 37],
    ]],
  ] as const) {
    const commands: (string | number)[][] = [];
    const sink: PathSink = {
      moveTo: (...coords) => commands.push(["M", ...coords]),
      lineTo: (...coords) => commands.push(["L", ...coords]),
      quadraticCurveTo: (...coords) => commands.push(["Q", ...coords]),
      bezierCurveTo: (...coords) => commands.push(["C", ...coords]),
    };
    router.drawVertices(sink, points, points.length / 2, gaps);
    expect(commands.filter(c => c[0] === "Q")).toHaveLength(2);
    expect(commands.slice(3, 7)).toEqual(expected);
    expect(commands.at(-1)).toEqual(["L", ...points.slice(-2)]);
    expect([router.left, router.top, router.right, router.bottom]).toEqual([0, 0, 100, 100]);
  }
});

test("crossing metadata remains stable on unchanged worker snapshots", () => {
  const cache = new RouteCache();
  const workload = createWorkload("dynamic");
  const snapshot = { revision: 1, positions: workload.positions, edges: workload.edges };
  const initial = cache.update(snapshot);
  const retained = cache.update({ ...snapshot, revision: 2 });
  expect(initial.crossingGapCount).toBeGreaterThan(0);
  expect(retained.crossingGapCount).toBe(initial.crossingGapCount);
  expect(retained.searched).toBe(0);
  expect(retained.changes).toEqual(initial.changes);
  const removal = cache.update({ ...snapshot, revision: 3, edges: workload.edges.map(() => null) });
  expect(removal.crossingGapCount).toBe(0);
  expect(removal.changes).toEqual([]);
  console.log("Crossing diagnostic:", JSON.stringify({
    cables: workload.edges.length, crossingGaps: initial.crossingGapCount,
    initialWorkerMs: initial.elapsedMs, retainedWorkerMs: retained.elapsedMs,
  }));
});
