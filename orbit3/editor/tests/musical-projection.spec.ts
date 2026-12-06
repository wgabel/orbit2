import { expect, test } from "@playwright/test";
import { projectMusicalPatch } from "../src/musical-projection";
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
  await expect(status).toContainText("Read-only patch preview · 2 nodes · 1 cables");
  await expect(status).toContainText("0 animated controls");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeDisabled();
  await expect(page.locator("canvas")).toHaveCount(1);
  await page.getByLabel("Workload").selectOption("dynamic");
  await expect(status).toContainText("500 nodes · 1000 cables");
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toBeEnabled();
});
