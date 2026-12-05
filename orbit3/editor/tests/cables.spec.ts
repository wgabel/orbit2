import { expect, test } from "@playwright/test";
import { CableSlots } from "../src/cables";
import { ConnectionController } from "../src/connection";
import { createWorkload, type VisualPorts } from "../src/workload";

const single: VisualPorts = { input: { signal: "audio", cardinality: "single" }, output: "audio" };
const multiple: VisualPorts = { input: { signal: "audio", cardinality: "multiple" }, output: "audio" };
const control: VisualPorts = { input: { signal: "control", cardinality: "single" }, output: "control" };

test("single input replacement is atomic and keeps stable slots and incident indexes", () => {
  const slots = new CableSlots([single, single, single, single, multiple, control],
    [{ from: 0, to: 2 }, { from: 0, to: 3 }]);
  expect(slots.canConnect(1, 2)).toBe(true);
  expect(slots.connect(1, 2)).toEqual({ id: 0, displaced: 0 });
  expect(slots.size).toBe(2);
  expect(slots.incoming(2)).toBe(0);
  expect([...slots.incident[0]]).toEqual([1]);
  expect([...slots.incident[1]]).toEqual([0]);

  const controller = new ConnectionController();
  controller.begin({ from: 1, existing: 0 });
  const commit = (source: { from: number; existing: number | null }, to: number) =>
    slots.connect(source.from, to, source.existing)?.id ?? null;
  expect(controller.complete(5, commit)).toBeNull(); // incompatible signal
  expect(controller.complete(1, commit)).toBeNull(); // self connection
  expect(controller.complete(2, commit)).toBeNull(); // unchanged destination
  expect(controller.pending).not.toBeNull();
  controller.cancel();
  expect(slots.slots).toEqual([{ from: 1, to: 2 }, { from: 0, to: 3 }]);

  controller.begin({ from: 1, existing: 0 });
  expect(controller.complete(3, commit)?.id).toBe(0);
  expect(controller.pending).toBeNull();
  expect(slots.slots).toEqual([{ from: 1, to: 3 }, null]);
  expect(slots.incoming(2)).toBeNull();
  expect(slots.incoming(3)).toBe(0);
  expect(slots.incident[0].size).toBe(0);
  expect(slots.size).toBe(1);
  expect(slots.connect(0, 4)).toEqual({ id: 1, displaced: null });
  expect(slots.connect(1, 4)).toEqual({ id: 2, displaced: null });
  expect(slots.size).toBe(3);
  expect(slots.connect(1, 4)).toBeNull(); // duplicate
  expect([...slots.incident[4]]).toEqual([1, 2]);
  expect(slots.connect(0, 5)).toBeNull();
  expect(slots.connect(0, 4, 99)).toBeNull();
  expect(slots.size).toBe(3);
});

test("benchmark graphs are unchanged and single-input workload has valid initial cardinality", () => {
  expect(createWorkload("dynamic").edges).toHaveLength(1000);
  expect(createWorkload("static").edges).toHaveLength(2000);
  const workload = createWorkload("dynamic-single");
  expect(workload.dynamic).toBe(true);
  expect(workload.edges).toHaveLength(500);
  expect(new Set(workload.edges.map(edge => edge.to)).size).toBe(500);
  expect(workload.ports.every(port => port.input?.cardinality === "single")).toBe(true);
});
