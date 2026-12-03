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
