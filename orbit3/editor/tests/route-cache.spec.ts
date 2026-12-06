import { expect, test } from "@playwright/test";
import { RouteCache } from "../src/route-cache";

test("cache retains unaffected paths and invalidates newly obstructed and incident paths", () => {
  const cache = new RouteCache();
  const positions = [
    { x: 0, y: 0 }, { x: 384, y: 0 }, { x: 192, y: 300 },
    { x: 0, y: 600 }, { x: 384, y: 600 },
  ];
  const edges = [{ from: 0, to: 1 }, { from: 3, to: 4 }];
  const first = cache.update({ revision: 1, positions, edges });
  expect(first.searched).toBe(2);
  expect(first.changes[0].result).toMatchObject({ kind: "routed", points: [156, 32, 384, 32] });
  const moved = positions.map((p, i) => i === 2 ? { x: 192, y: 0 } : p);
  const second = cache.update({ revision: 3, positions: moved, edges });
  expect(second.revision).toBe(3);
  expect(second.searched).toBe(1);
  expect(second.reused).toBe(1);
  expect(second.changes[0].result?.kind).toBe("routed");
  expect(second.changes[0].result).not.toEqual(first.changes[0].result);
  expect(second.changes[1].result).toBe(first.changes[1].result);
  const next = cache.update({ revision: 4, positions: moved.map((p, i) =>
    i === 4 ? { x: 576, y: 600 } : p), edges });
  expect(next.searched).toBe(1);
  expect(next.changes[0].result).toBe(second.changes[0].result);
  const removed = cache.update({ revision: 5, positions: moved, edges: [null, edges[1]] });
  expect(removed.changes.map(entry => entry.id)).toEqual([1]);
  const restored = cache.update({ revision: 6, positions: moved, edges });
  expect(restored.searched).toBe(1);
  expect(restored.changes[0].result).toEqual(second.changes[0].result);
});

test("failed path is retried when an obstructing node moves away", () => {
  const cache = new RouteCache();
  const edges = [{ from: 0, to: 1 }];
  const positions = [{ x: 0, y: 0 }, { x: 384, y: 0 }, { x: 160, y: 20 }];
  expect(cache.update({ revision: 1, positions, edges }).changes[0].result?.kind).toBe("unrouted");
  const reply = cache.update({ revision: 2, positions: [...positions.slice(0, 2), { x: 192, y: 300 }], edges });
  expect(reply.searched).toBe(1);
  expect(reply.changes[0].result?.kind).toBe("routed");
});

test("port-only reconnection invalidates cached route and uses actual endpoint coordinates", () => {
  const cache = new RouteCache();
  const positions = [{ x: 0, y: 0 }, { x: 384, y: 0 }];
  const first = cache.update({ revision: 1, positions, edges: [{ from: 0, to: 1 }] });
  expect(first.changes[0].result).toMatchObject({ kind: "routed", points: [156, 32, 384, 32] });
  const edges = [{ from: 0, to: 1, fromPort: 1, toPort: 1 }];
  const second = cache.update({ revision: 2, positions, edges });
  expect(second.searched).toBe(1);
  expect(second.changes[0].result).toMatchObject({ kind: "routed", points: [156, 48, 384, 48] });
  expect(cache.update({ revision: 3, positions, edges }).reused).toBe(1);
});
