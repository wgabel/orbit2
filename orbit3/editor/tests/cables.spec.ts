import { expect, test } from "@playwright/test";
import { CableSlots } from "../src/cables";
import { ConnectionController } from "../src/connection";
import { createWorkload, type VisualPorts } from "../src/workload";

const single: VisualPorts = { inputs: [{ signal: "audio", cardinality: "single" }], outputs: ["audio"] };
const multiple: VisualPorts = { inputs: [{ signal: "audio", cardinality: "multiple" }], outputs: ["audio"] };
const control: VisualPorts = { inputs: [{ signal: "control", cardinality: "single" }], outputs: ["control"] };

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
  expect(workload.ports.every(port => port.inputs[0]?.cardinality === "single")).toBe(true);
});

test("multiple port identities preserve independent inputs, output identities and modulation compatibility", () => {
  const multi: VisualPorts = {
    inputs: [
      { signal: "audio", cardinality: "single" },
      { signal: "audio", cardinality: "multiple" },
      { signal: "control", cardinality: "single" },
    ],
    outputs: ["audio", "control"],
  };
  const slots = new CableSlots([multi, single, multi, control], [{ from: 0, to: 2 }]);
  expect(slots.connect(0, 2, null, 0, 1)?.id).toBe(1);
  expect(slots.connect(0, 2, null, 1, 1)?.id).toBe(2);
  expect(slots.connect(0, 2, null, 1, 2)?.id).toBe(3);
  expect(slots.connect(0, 2, null, 1, 0)).toBeNull();
  expect(slots.connect(0, 2, null, 0, 2)).toBeNull();
  expect(slots.connect(0, 2, null, 1, 1)).toBeNull();
  expect(slots.connect(0, 2, null, 9, 1)).toBeNull();
  expect(slots.connect(1, 2)).toEqual({ id: 0, displaced: 0 });
  expect(slots.incoming(2, 0)).toBe(0);
  expect(slots.incoming(2, 1)).toBe(2);
  expect(slots.incoming(2, 2)).toBe(3);
  expect(slots.slots[1]).toEqual({ from: 0, to: 2, toPort: 1 });
  expect(slots.connect(3, 2, null, 0, 2)).toEqual({ id: 3, displaced: 3 });
  expect(slots.connect(0, 3, 2, 0, 0)).toBeNull(); // wrong source port
  expect(slots.connect(0, 3, 2, 1, 0)).toEqual({ id: 2, displaced: null });
  expect(slots.incoming(2, 1)).toBe(1);
  expect(slots.size).toBe(4);
});
