import { expect, test } from "@playwright/test";
import { ObstacleIndex, routeAroundObstacles, type Obstacle, type RoutedPort } from "../src/obstacle-routing";
import { createWorkload, NODE_WIDTH, NODE_HEIGHT } from "../src/workload";

function rect(id: number, x: number, y: number, width = 156, height = 96): Obstacle {
  return { id, left: x, top: y, right: x + width, bottom: y + height };
}

function assertClear(index: ObstacleIndex, points: readonly number[], from: RoutedPort, to: RoutedPort): void {
  expect(points.slice(0, 2)).toEqual([from.x, from.y]);
  expect(points.slice(-2)).toEqual([to.x, to.y]);
  expect(points[2]).toBeGreaterThan(from.x);
  expect(points[points.length - 4]).toBeLessThan(to.x);
  for (let i = 2; i < points.length; i += 2) {
    const x1 = points[i - 2], y1 = points[i - 1], x2 = points[i], y2 = points[i + 1];
    expect((x1 === x2) !== (y1 === y2)).toBe(true);
    // First/last normalized straight segment may be longer than its original
    // stub. A direct route can be one segment, so check the interior separately.
    const start = i === 2 ? Math.min(x2, from.x + 12) : x1;
    const end = i === points.length - 2 ? Math.max(start, to.x - 12) : x2;
    if (i === 2) expect(index.blocked(x1, y1, start, y1, from.node)).toBe(false);
    if (i === points.length - 2) expect(index.blocked(end, y2, x2, y2, to.node)).toBe(false);
    expect(index.blocked(start, y1, end, y2)).toBe(false);
  }
}

test("obstacle index handles boundaries, negative coordinates and large rectangles", () => {
  const index = new ObstacleIndex([rect(1, -100, -100, 40, 40), rect(2, 0, 100, 100000, 100)]);
  expect(index.blocked(-200, -80, 0, -80)).toBe(true);
  expect(index.blocked(-200, -110, 0, -110)).toBe(false);
  expect(index.blocked(-200, -80, 0, -80, 1)).toBe(false);
  expect(index.blocked(50000, 0, 50000, 250)).toBe(true);
  expect(index.blocked(-100000, 150, 100001, 150)).toBe(true);
  expect(() => index.blocked(0, 0, 10, 10)).toThrow("Non-orthogonal segment");
});

test("corridor search detours around an unrelated node and reports blocked ports", () => {
  const from = { node: 0, x: 156, y: 32 };
  const to = { node: 2, x: 384, y: 32 };
  const index = new ObstacleIndex([rect(0, 0, 0), rect(1, 192, 0), rect(2, 384, 0)]);
  const result = routeAroundObstacles(index, from, to, 7);
  expect(result.kind).toBe("routed");
  if (result.kind !== "routed") return;
  expect(result.points.length).toBeGreaterThan(4);
  assertClear(index, result.points, from, to);
  expect(routeAroundObstacles(index, from, to, 7)).toEqual(result);
  const reverse = routeAroundObstacles(index, { node: 2, x: 540, y: 32 }, { node: 0, x: 0, y: 32 });
  expect(reverse.kind).toBe("routed");
  if (reverse.kind === "routed") assertClear(index, reverse.points, { node: 2, x: 540, y: 32 }, { node: 0, x: 0, y: 32 });
  const blocked = new ObstacleIndex([rect(0, 0, 0), rect(2, 384, 0), rect(3, 160, 20, 20, 20)]);
  expect(routeAroundObstacles(blocked, from, to)).toEqual({ kind: "unrouted", candidates: 0 });
});

test("bounded search routes the existing 500 and 1000 node workloads", () => {
  for (const kind of ["dynamic", "static"] as const) {
    const workload = createWorkload(kind);
    const started = performance.now();
    const index = new ObstacleIndex(workload.positions.map((p, id) => rect(id, p.x, p.y, NODE_WIDTH, NODE_HEIGHT)));
    const indexMs = performance.now() - started;
    const startSearch = performance.now();
    let routed = 0, candidates = 0, vertices = 0;
    for (let slot = 0; slot < workload.edges.length; slot++) {
      const edge = workload.edges[slot];
      const a = workload.positions[edge.from], b = workload.positions[edge.to];
      const result = routeAroundObstacles(index, { node: edge.from, x: a.x + NODE_WIDTH, y: a.y + 32 },
        { node: edge.to, x: b.x, y: b.y + 32 }, slot);
      candidates += result.candidates;
      if (result.kind === "routed") {
        routed++;
        vertices += result.points.length / 2;
      }
    }
    const searchMs = performance.now() - startSearch;
    console.log("Obstacle routing diagnostic:", JSON.stringify({
      workload: kind, nodes: workload.positions.length, cables: workload.edges.length,
      routed, candidates, vertices, indexMs, searchMs,
    }));
    expect(routed).toBe(workload.edges.length);
    expect(candidates).toBeLessThanOrEqual(workload.edges.length * 24);
  }
});
