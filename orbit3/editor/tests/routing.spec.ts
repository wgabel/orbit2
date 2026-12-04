import { expect, test } from "@playwright/test";
import { CableRouter, orthogonalVertices, type PathSink } from "../src/routing";

test("orthogonal routes preserve ports, axis-aligned segments and outward stubs", () => {
  const points = new Float64Array(12);
  for (const [x1, y1, x2, y2] of [
    [0, 0, 100, 0], [0, 0, 100, 80], [0, 80, 100, 0],
    [100, 0, 0, 0], [100, 100, 0, 0], [0, 0, 0, 0], [0, 0, 5, 1],
  ]) {
    const n = orthogonalVertices(points, x1, y1, x2, y2, 1);
    expect(n).toBeLessThanOrEqual(6);
    expect([points[0], points[1]]).toEqual([x1, y1]);
    expect([points[2 * n - 2], points[2 * n - 1]]).toEqual([x2, y2]);
    expect(points[2]).toBeGreaterThan(x1);
    expect(points[2 * n - 4]).toBeLessThan(x2);
    for (let i = 1; i < n; i++) {
      const dx = points[2 * i] - points[2 * i - 2];
      const dy = points[2 * i + 1] - points[2 * i - 1];
      expect((dx === 0) !== (dy === 0)).toBe(true);
    }
  }
  orthogonalVertices(points, 0, 0, 100, 80, 1);
  const lane = points[2];
  orthogonalVertices(points, 0, 0, 100, 80, 2);
  expect(points[2] - lane).toBe(4);
});

test("rounded paths have finite bounded geometry and exact endpoints", () => {
  for (const style of ["orthogonal", "bezier"] as const) {
    const router = new CableRouter(style);
    const commands: number[][] = [];
    const sink: PathSink = {
      moveTo: (...coords) => commands.push(coords),
      lineTo: (...coords) => commands.push(coords),
      quadraticCurveTo: (...coords) => commands.push(coords),
      bezierCurveTo: (...coords) => commands.push(coords),
    };
    router.draw(sink, 100, 10, 0, 10, 3);
    expect(commands[0]).toEqual([100, 10]);
    expect(commands.at(-1)?.slice(-2)).toEqual([0, 10]);
    expect(commands.some(c => c.length === (style === "orthogonal" ? 4 : 6))).toBe(true);
    for (const command of commands) {
      for (let i = 0; i < command.length; i += 2) {
        expect(Number.isFinite(command[i]) && Number.isFinite(command[i + 1])).toBe(true);
        expect(command[i]).toBeGreaterThanOrEqual(router.left);
        expect(command[i]).toBeLessThanOrEqual(router.right);
        expect(command[i + 1]).toBeGreaterThanOrEqual(router.top);
        expect(command[i + 1]).toBeLessThanOrEqual(router.bottom);
      }
    }
  }
});
