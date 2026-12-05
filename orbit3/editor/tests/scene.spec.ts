import { expect, test } from "@playwright/test";

test("static and dynamic GPU workloads initialize and measure", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(status).toContainText("1000 nodes · 2000 cables");
  await expect(page.locator("canvas")).toBeVisible();

  await page.getByLabel("Workload").selectOption("dynamic");
  await expect(status).toContainText("500 nodes · 1000 cables · 500 visible · 2000 animated controls");
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).not.toContainText("500 visible · 2000 animated controls");
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(status).toContainText("500 visible · 2000 animated controls");
  await page.getByRole("button", { name: "Measure 5 s" }).click();
  await expect(status).toHaveAttribute("data-measurement", /"fps":/, { timeout: 20000 });
  const result = JSON.parse((await status.getAttribute("data-measurement"))!);
  expect(result.frames).toBeGreaterThan(0);
  expect(result.fps).toBeGreaterThan(0);
  expect(result.p95FrameMs).toBeGreaterThan(0);
  expect(result.valid).toBe(true);
  expect(result.minVisibleNodes).toBe(500);
  expect(result.maxVisibleControls).toBe(2000);
  expect(result.renderer).toBe("webgl");
  await expect(page.getByRole("button", { name: "Copy report" })).toBeEnabled();
  console.log("GPU diagnostic (software WebGL):", JSON.stringify(result));
  expect(errors).toEqual([]);
});

test("WebGPU selection reports actual backend and explicit fallback", async ({ page }) => {
  // Deterministic compatibility scenario even when CI exposes a software adapter.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "gpu", { configurable: true, value: undefined });
  });
  await page.goto("/?renderer=webgpu&workload=dynamic");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(status).toHaveAttribute("data-renderer", "webgl");
  await expect(status).toHaveAttribute("data-requested-renderer", "webgpu");
  await expect(status).toContainText("WEBGL (fallback from WEBGPU)");
  await expect(page.getByLabel("Renderer")).toHaveValue("webgpu");
  await expect(status).toContainText("500 nodes");
  await page.getByLabel("Renderer").selectOption("webgl");
  await expect(status).toHaveAttribute("data-requested-renderer", "webgl");
  await expect(status).toHaveAttribute("data-ready", "true");
  await expect(status).toContainText("500 nodes");
});

test("WebGPU request initializes supported renderer or reports fallback", async ({ page }) => {
  await page.goto("/?renderer=webgpu");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(status).toHaveAttribute("data-requested-renderer", "webgpu");
  await expect(status).toHaveAttribute("data-renderer", /^(webgpu|webgl)$/);
  const actual = await status.getAttribute("data-renderer");
  if (actual === "webgl") await expect(status).toContainText("fallback from WEBGPU");
  else await expect(status).toContainText("WEBGPU · 1000 nodes");
  console.log("WebGPU request on CI: actual renderer =", actual);
});

test.describe("adaptive labels and resolution", () => {
  test.use({ deviceScaleFactor: 2 });

  test("hide detail at fit and render cached labels at close zoom", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    await page.goto("/?workload=dynamic&detail=adaptive&resolution=native");
    const status = page.locator("#status");
    await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
    await expect(status).toContainText("500 visible · 0 animated controls · 0 labels");
    await page.getByRole("button", { name: "100%", exact: true }).click();
    await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
    await page.getByRole("button", { name: "Measure 5 s" }).click();
    await expect(status).toHaveAttribute("data-measurement", /"fps":/, { timeout: 20000 });
    const result = JSON.parse((await status.getAttribute("data-measurement"))!);
    expect(result.detail).toBe("adaptive");
    expect(result.renderResolution).toBe(2);
    expect(result.minVisibleLabels).toBeGreaterThan(0);
    expect(result.maxVisibleLabels).toBe(result.maxVisibleNodes * 5);
    expect(result.maxVisibleControls).toBe(result.maxVisibleNodes * 4);
    expect(result.maxVisibleNodes).toBeLessThan(500);
    expect(result.valid).toBe(true);
    await page.getByLabel("Workload").selectOption("static");
    await expect(status).toContainText("0 animated controls · 0 labels");
    await page.getByRole("button", { name: "100%", exact: true }).click();
    await expect(status).toHaveText(/· 0 animated controls · [1-9]\d* labels/);
    expect(errors).toEqual([]);
  });
});


test("edit node header and slider without rebuilding the scene", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic&detail=adaptive");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  await page.getByRole("button", { name: "Edit", exact: true }).click();
  await expect(page.getByRole("button", { name: "Edit", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Measure 5 s" }).click();
  const canvas = (await page.locator("canvas").boundingBox())!;
  // Fixed grid: centered world (2382,1226), node at (2304,1116).
  const left = canvas.x + canvas.width / 2 - 78;
  const top = canvas.y + canvas.height / 2 - 110;
  await page.mouse.move(left + 25, top + 8);
  await page.mouse.down();
  await page.mouse.move(left + 55, top + 28, { steps: 4 });
  await page.mouse.up();
  await expect(status).toHaveAttribute("data-last-edit", /"kind":"node"/);
  let result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ node: 237, x: 2334, y: 1136, cancelled: false });
  // Edit first slider on the moved node. Override survives telemetry ticks.
  await page.mouse.move(left + 30 + 12 + 38, top + 20 + 28);
  await page.mouse.down();
  await page.mouse.move(left + 30 + 12 + 57, top + 20 + 28);
  await page.mouse.up();
  await expect(status).toHaveAttribute("data-last-edit", /"kind":"control"/);
  result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ node: 237, row: 0, cancelled: false });
  expect(result.value).toBeCloseTo(0.75, 2);
  await expect(status).toHaveAttribute("data-measurement", /"nodeUpdates":/, { timeout: 20000 });
  const measured = JSON.parse((await status.getAttribute("data-measurement"))!);
  expect(measured.nodeUpdates).toBeGreaterThan(0);
  expect(measured.controlUpdates).toBeGreaterThan(0);
  expect(measured.rebuiltCableBatches).toBeLessThanOrEqual(measured.nodeUpdates * 4);
  expect(measured.rebuiltCableBatches).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});


test("create, reconnect, cancel and remove a selected cable", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic&detail=adaptive&edit=1");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  const canvas = (await page.locator("canvas").boundingBox())!;
  const left = canvas.x + canvas.width / 2 - 78;
  const top = canvas.y + canvas.height / 2 - 110;
  const output = { x: left + 156, y: top + 32 };
  const input = { x: left + 384, y: top + 32 };
  const next = { x: left + 192, y: top + 124 + 32 };
  async function drag(from: { x: number; y: number }, to: { x: number; y: number }) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
  }
  await drag(output, input);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"connect"/);
  let result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ from: 237, to: 239, id: 1000, cancelled: false });
  await expect(status).toContainText("1001 cables");
  await drag(input, next);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"reconnect"/);
  result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ from: 237, to: 263, id: 1000, cancelled: false });
  await drag(next, { x: next.x - 20, y: next.y + 48 });
  await expect(status).toHaveAttribute("data-last-edit", /"action":"pending"/);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(status).toHaveAttribute("data-last-edit", /"action":"cancel"/);
  await expect(status).toContainText("1001 cables");
  await page.mouse.click(next.x, next.y);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"select"/);
  await page.getByRole("button", { name: "Remove cable" }).click();
  await expect(status).toHaveAttribute("data-last-edit", /"action":"remove"/);
  await expect(status).toContainText("1000 cables");
  await drag(output, input);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"connect"/);
  result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result.id).toBe(1000); // Free slot reused rather than growing all batches.
  await drag(output, input);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"pending"/);
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(status).toHaveAttribute("data-last-edit", /"action":"cancel"/);
  await expect(status).toContainText("1001 cables");
  expect(errors).toEqual([]);
});


test("persistent connection survives fit, zoom and pan to a distant input", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic&detail=adaptive&edit=1");
  const status = page.locator("#status");
  const overlay = page.getByRole("region", { name: "Active operation" });
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  const canvas = (await page.locator("canvas").boundingBox())!;
  const left = canvas.x + canvas.width / 2 - 78;
  const top = canvas.y + canvas.height / 2 - 110;
  await page.mouse.click(left + 156, top + 32);
  await expect(overlay).toContainText("Connecting from NODE 0238");
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(status).toContainText("500 visible · 0 animated controls");
  await expect(overlay).toBeVisible();
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  for (let i = 0; i < 3; i++) {
    await page.mouse.move(canvas.x + canvas.width - 40, canvas.y + 80);
    await page.mouse.down();
    await page.mouse.move(canvas.x + canvas.width - 424, canvas.y + 80, { steps: 6 });
    await page.mouse.up();
  }
  await expect(overlay).toBeVisible();
  // Pan 1152 world units; node 243 is now at the original node 237's position.
  // Allow the coalesced camera transform to reach the next display frame.
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.mouse.click(left, top + 32);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"connect"/);
  const result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ from: 237, to: 243, cancelled: false });
  await expect(overlay).toBeHidden();
  await expect(status).toContainText("1001 cables");
  await page.mouse.click(left + 156, top + 32);
  await expect(overlay).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(overlay).toBeHidden();
  await expect(status).toContainText("1001 cables");
  expect(errors).toEqual([]);
});


test("orthogonal cables reuse scene rendering and cache routes across camera changes", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic&cables=orthogonal");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(page.getByLabel("Cable style")).toHaveValue("orthogonal");
  await expect(status).toContainText("500 visible · 2000 animated controls");
  await page.getByRole("button", { name: "Measure 5 s" }).click();
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await page.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(status).toHaveAttribute("data-measurement", /"cableStyle":"orthogonal"/, { timeout: 20000 });
  const result = JSON.parse((await status.getAttribute("data-measurement"))!);
  expect(result.valid).toBe(true);
  expect(result.initialRouteCount).toBe(1000);
  expect(result.initialRouteBuildMs).toBeGreaterThanOrEqual(0);
  expect(result.routeBuildCount).toBe(0);
  expect(result.rebuiltCableBatches).toBe(0);
  expect(result.fps).toBeGreaterThan(0);
  console.log("Orthogonal GPU diagnostic (software WebGL, camera changes):", JSON.stringify(result));
  expect(errors).toEqual([]);
});


test("worker routes publish in batches and update after a committed node drag", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic&detail=adaptive&edit=1&cables=obstacle");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(status).toHaveAttribute("data-routing", "ready", { timeout: 20000 });
  await expect(page.getByLabel("Cable style")).toHaveValue("obstacle");
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  const canvas = (await page.locator("canvas").boundingBox())!;
  const left = canvas.x + canvas.width / 2 - 78;
  const top = canvas.y + canvas.height / 2 - 110;
  await page.getByRole("button", { name: "Measure 5 s" }).click();
  await page.mouse.move(left + 25, top + 8);
  await page.mouse.down();
  await page.mouse.move(left + 25, top + 18, { steps: 4 });
  await page.mouse.up();
  await expect(status).toHaveAttribute("data-last-edit", /"kind":"node"/);
  await expect(status).toHaveAttribute("data-routing", /^(ready|fallback)$/, { timeout: 20000 });
  await expect(status).toHaveAttribute("data-measurement", /"cableStyle":"obstacle"/, { timeout: 20000 });
  const result = JSON.parse((await status.getAttribute("data-measurement"))!);
  expect(result.nodeUpdates).toBeGreaterThan(0);
  expect(result.totalSearchedRoutes).toBeGreaterThan(1000);
  expect(result.searchedRoutes).toBeGreaterThan(0);
  expect(result.searchedRoutes).toBeLessThan(1000);
  expect(result.reusedRoutes).toBeGreaterThan(0);
  expect(result.routingStatus).toMatch(/^(ready|fallback)$/);
  console.log("Obstacle worker diagnostic:", JSON.stringify(result));
  expect(errors).toEqual([]);
});


test("single-input drag and persistent reconnection atomically displace occupied cables", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/?workload=dynamic-single&detail=adaptive&edit=1&cables=obstacle-trunks");
  const status = page.locator("#status");
  await expect(status).toHaveAttribute("data-ready", "true", { timeout: 20000 });
  await expect(status).toContainText("500 nodes · 500 cables");
  await expect(status).toHaveAttribute("data-routing", "ready", { timeout: 20000 });
  await page.getByRole("button", { name: "100%", exact: true }).click();
  await expect(status).toHaveText(/· [1-9]\d* animated controls · [1-9]\d* labels/);
  const canvas = (await page.locator("canvas").boundingBox())!;
  const left = canvas.x + canvas.width / 2 - 78;
  const top = canvas.y + canvas.height / 2 - 110;
  const output = { x: left + 156, y: top + 32 };
  const input = { x: left + 384, y: top + 32 };
  const next = { x: left + 192, y: top + 124 + 32 };
  await page.mouse.move(output.x, output.y);
  await page.mouse.down();
  await page.mouse.move(input.x, input.y, { steps: 6 });
  await page.mouse.up();
  await expect(status).toHaveAttribute("data-last-edit", /"action":"connect"/);
  let result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ id: 238, from: 237, to: 239, cancelled: false });
  await expect(status).toContainText("500 cables");
  await page.mouse.move(input.x, input.y);
  await page.mouse.down();
  await page.mouse.move(input.x - 20, input.y + 48, { steps: 4 });
  await page.mouse.up();
  const overlay = page.getByRole("region", { name: "Active operation" });
  await expect(overlay).toBeVisible();
  await expect(status).toContainText("500 cables");
  await page.mouse.click(next.x, next.y);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"reconnect"/);
  result = JSON.parse((await status.getAttribute("data-last-edit"))!);
  expect(result).toMatchObject({ id: 238, from: 237, to: 263, cancelled: false });
  await expect(overlay).toBeHidden();
  await expect(status).toContainText("499 cables");
  await expect(status).toHaveAttribute("data-routing", /^(ready|fallback)$/, { timeout: 20000 });
  await page.mouse.click(next.x, next.y);
  await expect(status).toHaveAttribute("data-last-edit", /"action":"select"/);
  expect(JSON.parse((await status.getAttribute("data-last-edit"))!).id).toBe(238);
  await page.getByRole("button", { name: "Remove cable" }).click();
  await expect(status).toContainText("498 cables");
  expect(errors).toEqual([]);
});
