import { expect, test } from "@playwright/test";
import { BatchTrunks, sourceTrunks } from "../src/trunks";
import { CableRouter, type PathSink } from "../src/routing";
import type { RouteResult } from "../src/obstacle-routing";

const path = (points: number[]): RouteResult => ({ kind: "routed", points, candidates: 1 });

test("shared prefixes retain exact membership and exclude unrelated sources", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 0, to: 3 }, { from: 4, to: 5 }];
  const routes = [path([0, 0, 30, 0, 30, 20, 100, 20]),
    path([0, 0, 50, 0, 50, 40, 100, 40]),
    path([0, 0, 70, 0, 70, 60, 100, 60]), path([0, 0, 70, 0])];
  expect(sourceTrunks(edges, routes)).toEqual([
    { source: 0, sourcePort: 0, x: 0, y: 0, endX: 24, members: [0, 1, 2] },
    { source: 0, sourcePort: 0, x: 24, y: 0, endX: 44, members: [1, 2] },
  ]);
  expect(sourceTrunks([null, ...edges.slice(1)], routes)).toEqual([
    { source: 0, sourcePort: 0, x: 0, y: 0, endX: 44, members: [1, 2] },
  ]);
});

test("unrouted and short prefixes cannot create shared trunks", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 0, to: 3 }];
  expect(sourceTrunks(edges, [path([0, 0, 12, 0]), path([0, 0, 100, 0]),
    { kind: "unrouted", candidates: 0 }])).toEqual([]);
});

test("batch trunks preserve coverage when an owner is removed or invalidated", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 0, to: 3 }, { from: 4, to: 5 }];
  const routes = new Map<number, RouteResult>([
    [0, path([0, 0, 30, 0, 30, 20, 100, 20])],
    [1, path([0, 0, 50, 0, 50, 40, 100, 40])],
    [2, path([0, 0, 70, 0, 70, 60, 100, 60])],
    [3, path([0, 0, 90, 0])],
  ]);
  const batch = new BatchTrunks();
  batch.prepare(edges, routes, 0, 4);
  expect(edges.map((edge, id) => batch.startX(id, edge, routes))).toEqual([24, 44, undefined, undefined]);
  routes.delete(2); // local preview invalidation before worker publication
  batch.prepare(edges, routes, 0, 4);
  expect(batch.startX(0, edges[0], routes)).toBe(24);
  expect(batch.startX(1, edges[1], routes)).toBeUndefined();
  batch.prepare([edges[0], null, edges[2], edges[3]], routes, 0, 4);
  expect(batch.startX(0, edges[0], routes)).toBeUndefined();
  // Never rely on a separately published batch to cover omitted geometry.
  routes.set(2, path([0, 0, 70, 0, 70, 60, 100, 60]));
  batch.prepare(edges, routes, 0, 1);
  expect(batch.startX(0, edges[0], routes)).toBeUndefined();
  // Defensive coordinate mismatch must not merge unrelated geometry.
  routes.set(2, path([0, 5, 70, 5, 70, 60, 100, 60]));
  batch.prepare(edges, routes, 0, 4);
  expect(batch.startX(0, edges[0], routes)).toBeUndefined();
});

test("shared rendering omits only the initial straight stroke; selection is complete", () => {
  const points = [0, 0, 50, 0, 50, 100, 100, 100];
  const router = new CableRouter("obstacle-trunks");
  const commands: (string | number)[][] = [];
  const sink: PathSink = {
    moveTo: (...coords) => commands.push(["M", ...coords]),
    lineTo: (...coords) => commands.push(["L", ...coords]),
    quadraticCurveTo: (...coords) => commands.push(["Q", ...coords]),
    bezierCurveTo: (...coords) => commands.push(["C", ...coords]),
  };
  router.drawVertices(sink, points, 4, [2, 40], 44);
  const bundled = commands.slice();
  expect(bundled[0]).toEqual(["M", 44, 0]);
  expect(bundled).toContainEqual(["M", 50, 43]);
  expect(bundled.at(-1)).toEqual(["L", 100, 100]);
  expect([router.left, router.top, router.right, router.bottom]).toEqual([0, 0, 100, 100]);
  commands.length = 0;
  router.drawVertices(sink, points, 4, [2, 40]); // highlighting uses full route
  expect(commands[0]).toEqual(["M", 0, 0]);
  expect(commands.slice(1)).toEqual(bundled.slice(1));
});

test("different outputs of the same node never share trunks", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2, fromPort: 1 }, { from: 0, to: 3, fromPort: 1 }];
  // Coincident geometry is deliberate: identity alone must keep ports apart.
  const routes = [path([0, 0, 50, 0]), path([0, 0, 70, 0]), path([0, 0, 90, 0])];
  expect(sourceTrunks(edges, routes)).toEqual([
    { source: 0, sourcePort: 1, x: 0, y: 0, endX: 64, members: [1, 2] },
  ]);
  const batch = new BatchTrunks();
  const map = new Map(routes.map((route, id) => [id, route]));
  batch.prepare(edges, map, 0, 3);
  expect(edges.map((edge, id) => batch.startX(id, edge, map))).toEqual([undefined, 64, undefined]);
});
