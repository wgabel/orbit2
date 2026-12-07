import { expect, test } from "@playwright/test";
import { projectMusicalPatch } from "../src/musical-projection";
import { portIndexAt } from "../src/workload";
import { ConnectionController } from "../src/connection";
import type { NodeSpec, Patch } from "../src/musical-session";

const catalog: NodeSpec[] = [
  { kind: "oscillator", inputs: [], outputs: [{ id: "audio_out", signal: "audio", modulation: false }],
    parameters: [{ id: "frequency", default: 440, min: 0, max: 20000 }] },
  { kind: "gain", inputs: [{ id: "audio_in", signal: "audio", modulation: false },
    { id: "gain_in", signal: "audio", modulation: true }],
    outputs: [{ id: "audio_out", signal: "audio", modulation: false }],
    parameters: [{ id: "gain", default: 1, min: 0, max: 4 }] },
];
const patch: Patch = {
  schema_version: 1,
  nodes: [{ id: "osc", kind: "oscillator", parameters: { frequency: 220 } },
    { id: "g", kind: "gain", parameters: {} }],
  connections: [{ from: { node: "osc", port: "audio_out" }, to: { node: "g", port: "gain_in" }, amount: 0.5 }],
};

test("projection resolves exact ports and base values without changing source", () => {
  const projected = projectMusicalPatch(patch, catalog);
  expect(projected.edges).toEqual([{ from: 0, to: 1, fromPort: 0, toPort: 1 }]);
  expect(projected.musical?.[0].controls[0].value).toBe(220);
  expect(projected.musical?.[1].controls[0].value).toBe(1);
  expect(projected.positions[1].height).toBeGreaterThan(projected.positions[0].height!);
  expect(projected.dynamic).toBe(false);
  expect(() => projectMusicalPatch(patch, catalog.slice(0, 1))).toThrow("Cannot project node");
});

test("import catalog and patch into existing canvas without animated controls", async ({ page }) => {
  await page.goto("/?cables=obstacle&detail=adaptive");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await page.locator("#preview-file").setInputFiles({
    name: "preview.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ catalog, patch })),
  });
  await expect(status).toContainText("Local patch preview · 2 nodes · 1 cables");
  await expect(status).toContainText("0 animated controls");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.getByLabel("Workload").selectOption("dynamic");
  await expect(status).toContainText("500 nodes · 1000 cables");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
});

test("port hit regions resolve nearest row and preserve distinct source and destination identities", () => {
  expect(portIndexAt(47, 3, 20)).toBe(1);
  expect(portIndexAt(63, 3, 20)).toBe(2);
  expect(portIndexAt(32, 0, 20)).toBeNull();
  expect(portIndexAt(90, 2, 10)).toBeNull();
  const controller = new ConnectionController();
  controller.begin({ from: 4, fromPort: 2, existing: 8 });
  expect(controller.complete(7, () => null, 3)).toBeNull();
  expect(controller.pending?.fromPort).toBe(2);
  const result = controller.complete(7, (source, node, port) => {
    expect(source.fromPort).toBe(2);
    expect(source.existing).toBe(8);
    expect(node).toBe(7);
    expect(port).toBe(3);
    return 8;
  }, 3);
  expect(result?.id).toBe(8);
  expect(controller.pending).toBeNull();
});

test("local musical cable and parameter gestures use projected geometry", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 });
  await page.goto("/?detail=adaptive");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await page.locator("#preview-file").setInputFiles({
    name: "preview.json", mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ catalog, patch })),
  });
  await expect(status).toContainText("Local patch preview · 2 nodes · 1 cables");
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  const projected = projectMusicalPatch(patch, catalog);
  const canvas = (await page.locator("canvas").boundingBox())!;
  const scale = Math.min(1, (canvas.width - 24) / projected.width, (canvas.height - 24) / projected.height);
  const x = canvas.x + (canvas.width - projected.width * scale) / 2;
  const y = canvas.y + (canvas.height - projected.height * scale) / 2;
  await page.mouse.move(x + 240 * scale, y + 32 * scale);
  await page.mouse.down();
  await page.mouse.move(x + 300 * scale, y + 32 * scale, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => JSON.parse((await status.getAttribute("data-last-edit")) ?? "{}")).toMatchObject({
    kind: "cable", action: "connect", from: 0, fromPort: 0, to: 1, toPort: 0,
  });
  await expect(status).toContainText("2 nodes · 2 cables");
  // Oscillator row starts at y=48; bar center is y=66 and width is 216.
  await page.mouse.click(x + 120 * scale, y + 66 * scale);
  await expect.poll(async () => JSON.parse((await status.getAttribute("data-last-edit")) ?? "{}")).toMatchObject({
    kind: "control", node: 0, row: 0, value: 0.5, cancelled: false,
  });
  await expect(status).toContainText("0 animated controls");
});
