// Required short published-app check. The original exhaustive suite runs on demand.
import assert from "node:assert/strict";
import { chromium, server, version, requests } from "./PublishedSmokeHost.mjs";
import { fitCanvas } from "./CanvasNavigationSmoke.mjs";

const url = "http://127.0.0.1:" + server.address().port;
const started = performance.now();
let browser;
async function waitForSavedPatch(page, nodeId) {
    // Resolve each IndexedDB read before deciding whether the debounced save finished.
    for (let i = 0; i < 100; i++) {
        const saved = await page.evaluate(async () => {
            const db = await new Promise((resolve, reject) => {
                const request = indexedDB.open("orbit2-patches", 1);
                request.onsuccess = () => resolve(request.result);
                request.onerror = () => reject(request.error);
            });
            try {
                if (!db.objectStoreNames.contains("workspace")) return null;
                const json = await new Promise((resolve, reject) => {
                    const request = db.transaction("workspace").objectStore("workspace").get("current");
                    request.onsuccess = () => resolve(request.result);
                    request.onerror = () => reject(request.error);
                });
                return json ? JSON.parse(json) : null;
            } finally { db.close(); }
        });
        if (saved?.rootGraph.nodes.length === 5 && saved.rootGraph.connections.length === 4 &&
            saved.rootGraph.nodes.find(node => node.id === nodeId)?.parameters.some(
                parameter => parameter.key === "frequency" && parameter.baseValue === 330)) return;
        await page.waitForTimeout(100);
    }
    assert.fail("Edited patch was not saved");
}

try {
    browser = await chromium.launch({ executablePath: process.env.ORBIT_CHROME, headless: true,
        args: ["--no-sandbox", "--mute-audio"] });
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", error => console.error(error.message));
    page.on("console", message => { if (message.type() === "error") console.error(message.text()); });
    await page.goto(url);
    const status = page.locator(".playback-toolbar").getByRole("status");
    const play = page.getByRole("button", { name: "Play patch" });
    const articles = page.locator(".node-frame");
    const count = page.locator(".canvas-count");
    const build = page.locator(".workspace-build");
    await status.filter({ hasText: /Ready/ }).waitFor({ timeout: 30000 });
    await count.filter({ hasText: /^4 nodes · 3 connections$/ }).waitFor();
    const carrierId = await articles.nth(1).getAttribute("data-node-id");
    assert.ok(carrierId);
    const carrier = articles.and(page.locator(`[data-node-id="${carrierId}"]`));
    const expandCarrier = async () => {
        const toggle = carrier.locator(".node-expand-toggle[aria-expanded=false]");
        if (await toggle.count()) await toggle.click();
    };
    await expandCarrier();
    const frequency = carrier.getByRole("spinbutton", { name: "Frequency (Hz)" });
    const marker = carrier.locator(".parameter-slider").filter({ has: page.getByRole("spinbutton", { name: "Frequency (Hz)" }) }).locator(".parameter-effective-marker");
    assert.equal(await build.getAttribute("data-build-commit"), version);
    assert.equal(await build.getAttribute("data-build-number"), process.env.GITHUB_RUN_NUMBER);
    assert.equal(await frequency.inputValue(), "440");

    // Add a node through the actual library and connect a second modulation input.
    await page.getByRole("button", { name: "Nodes", exact: true }).click();
    await page.locator('.node-library-panel [data-node-key="generator.oscillator"] .node-library-add').click();
    await count.filter({ hasText: /^5 nodes · 3 connections$/ }).waitFor();
    await page.locator(".node-library-panel").waitFor({ state: "hidden" });
    await expandCarrier();
    await fitCanvas(page);
    await play.click();
    await status.filter({ hasText: /^Playing revision \d+$/ }).waitFor({ timeout: 30000 });
    let revision = Number((await status.innerText()).match(/Playing revision (\d+)/)[1]);
    await marker.waitFor({ timeout: 10000 });
    // Real pointer focus + typing, not fill() (which selects the old value itself).
    await frequency.click();
    await page.keyboard.insertText("330");
    await status.filter({ hasText: new RegExp("^Playing revision " + (++revision) + "$") }).waitFor({ timeout: 15000 });
    assert.equal(await frequency.inputValue(), "330");
    await articles.nth(0).getByRole("button", { name: "Output: Signal (Audio)" }).press("Enter");
    await carrier.getByRole("button", { name: "Input: Amplitude (Modulation)" }).press("Enter");
    await count.filter({ hasText: /^5 nodes · 4 connections$/ }).waitFor();
    await status.filter({ hasText: new RegExp("^Playing revision " + (++revision) + "$") }).waitFor({ timeout: 15000 });
    const amplitude = carrier.locator(".parameter-slider").filter({
        has: page.getByRole("spinbutton", { name: "Amplitude (normalized)" }) });
    await amplitude.locator(".parameter-effective-marker").waitFor({ timeout: 10000 });
    await page.getByRole("button", { name: "Stop", exact: true }).click();
    await status.filter({ hasText: /Ready/ }).waitFor({ timeout: 10000 });
    await waitForSavedPatch(page, carrierId);
    await page.reload();
    await status.filter({ hasText: /Ready/ }).waitFor({ timeout: 30000 });
    await count.filter({ hasText: /^5 nodes · 4 connections$/ }).waitFor();
    await expandCarrier();
    await frequency.waitFor();
    assert.equal(await frequency.inputValue(), "330");
    assert.equal(await page.getByRole("alert").count(), 0, await page.getByRole("alert").allTextContents());
    await page.close();

    // Independent mobile context: recover a stale entry, play and stop.
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
    await mobile.goto(url + "/?test-stale=1", { waitUntil: "domcontentloaded" });
    await mobile.waitForURL(target => target.searchParams.get("orbit-build") === version);
    assert.equal(await mobile.locator(".workspace-build").getAttribute("data-build-commit"), version);
    const mobilePlay = mobile.getByRole("button", { name: "Play patch" });
    await mobilePlay.waitFor({ timeout: 30000 });
    await mobilePlay.click();
    const mobileStatus = mobile.locator(".playback-toolbar [role=status]");
    await mobileStatus.filter({ hasText: /^Playing revision \d+$/ }).waitFor({ timeout: 30000 });
    await mobile.getByRole("button", { name: "Stop", exact: true }).click();
    await mobileStatus.filter({ hasText: /Ready/ }).waitFor({ timeout: 10000 });
    const mobileCarrier = mobile.locator(".node-frame").nth(1);
    const mobileToggle = mobileCarrier.locator(".node-expand-toggle[aria-expanded=false]");
    if (await mobileToggle.count()) await mobileToggle.tap();
    await fitCanvas(mobile);
    const mobileFrequency = mobileCarrier.getByRole("spinbutton", { name: "Frequency (Hz)" });
    assert.equal(await mobileFrequency.inputValue(), "440");
    await mobileFrequency.tap();
    await mobile.keyboard.insertText("330");
    assert.equal(await mobileFrequency.inputValue(), "330");
    await mobile.close();

    assert.ok(requests.has("/build-manifest.json"));
    for (const file of ["tokens.css", "base.css", "components.css", "components/graph-workspace.css", "components/mobile-workspace.css"])
        assert.ok(requests.has(`/css-${version}/${file}`), "Missing versioned stylesheet: " + file);
    for (const file of ["audio.js", "AudioEngine.js", "Faust/FaustCompilerWorker.js", "generated/compiler/index.js"])
        assert.ok(requests.has(`/_content/Orbit.Infrastructure/audio-${version}/${file}`), "Missing versioned audio asset: " + file);
    // Synchronized playback loads this worklet in the full suite, not in this patch.
    // Check that it is served by the published build without claiming it was executed.
    const transportAsset = await fetch(`${url}/_content/Orbit.Infrastructure/audio-${version}/Components/TransportSignalProcessor.js`);
    assert.ok(transportAsset.ok, `Missing published transport worklet: HTTP ${transportAsset.status}`);
    await transportAsset.arrayBuffer();
    assert.ok(requests.has(`/_content/Orbit.Infrastructure/persistence-${version}/patchStorage.js`));
    assert.ok(requests.has(`/js-${version}/canvasDom.js`));
    assert.ok([...requests].every(path => !/^\/(css|js)\//.test(path) && !/^\/_content\/Orbit\.Infrastructure\/(audio|persistence)\//.test(path)),
        "Unversioned browser asset requested");
    console.log("PUBLISHED QUICK SMOKE PASSED " + Math.round(performance.now() - started) + "ms");
} finally {
    await browser?.close();
    server.close();
}
