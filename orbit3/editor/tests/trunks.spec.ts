import { expect, test } from "@playwright/test";
import { sourceTrunks } from "../src/trunks";
import type { RouteResult } from "../src/obstacle-routing";

const path = (points: number[]): RouteResult => ({ kind: "routed", points, candidates: 1 });

test("shared prefixes retain exact membership and exclude unrelated sources", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 0, to: 3 }, { from: 4, to: 5 }];
  const routes = [path([0, 0, 30, 0, 30, 20, 100, 20]),
    path([0, 0, 50, 0, 50, 40, 100, 40]),
    path([0, 0, 70, 0, 70, 60, 100, 60]), path([0, 0, 70, 0])];
  expect(sourceTrunks(edges, routes)).toEqual([
    { source: 0, x: 0, y: 0, endX: 24, members: [0, 1, 2] },
    { source: 0, x: 24, y: 0, endX: 44, members: [1, 2] },
  ]);
  expect(sourceTrunks([null, ...edges.slice(1)], routes)).toEqual([
    { source: 0, x: 0, y: 0, endX: 44, members: [1, 2] },
  ]);
});

test("unrouted and short prefixes cannot create shared trunks", () => {
  const edges = [{ from: 0, to: 1 }, { from: 0, to: 2 }, { from: 0, to: 3 }];
  expect(sourceTrunks(edges, [path([0, 0, 12, 0]), path([0, 0, 100, 0]),
    { kind: "unrouted", candidates: 0 }])).toEqual([]);
});
