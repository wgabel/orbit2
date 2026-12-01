// Reuse the published editor smoke browser. Optional matched technical fixtures
// isolate parameter inventory without running DSP or adding a separate workflow.
import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import { appendFileSync } from "node:fs";

export async function readCurrentPatch(page) {
    return page.evaluate(async () => {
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
}

const required = ["file-read", "deserialize", "prepare", "graph-restore",
    "navigation", "transport", "recovery-write", "workspace-swap",
    "modulation-ranges", "finalize", "completion"];

function parseStages(raw) {
    assert.ok(raw, "Patch load stage report missing");
    const result = Object.fromEntries(raw.split(";").map(item => {
        const [key, value] = item.split("=");
        return [key, Number(value)];
    }));
    assert.deepEqual(Object.keys(result), required);
    assert.ok(Object.values(result).every(ms => Number.isFinite(ms) && ms >= 0));
    return result;
}

function appendCopies(document, prototype, count, offset) {
    assert.ok(prototype && !prototype.composite);
    const layout = document.canvasLayouts.find(item => item.graphId === document.rootGraph.id);
    assert.ok(layout);
    for (let i = 0; i < count; i++) {
        const node = structuredClone(prototype);
        node.id = randomUUID();
        for (const parameter of node.parameters) parameter.id = randomUUID();
        for (const port of node.ports) port.id = randomUUID();
        document.rootGraph.nodes.push(node);
        const index = offset + i;
        layout.positions.push({ nodeId: node.id, x: (index % 10) * 320,
            y: 1200 + Math.floor(index / 10) * 460 });
    }
}

async function obtainSequencer(page) {
    await page.getByRole("button", { name: "Nodes", exact: true }).click();
    await page.locator('.node-library-panel [data-node-key="generator.note-sequencer"] .node-library-add').click();
    await page.locator(".node-library-panel").waitFor({ state: "hidden" });
    for (let i = 0; i < 100; i++) {
        const saved = await readCurrentPatch(page);
        const node = saved?.rootGraph.nodes.find(item => item.typeKey === "generator.note-sequencer");
        if (node) return node;
        await page.waitForTimeout(100);
    }
    assert.fail("Native sequencer prototype was not persisted");
}

export async function profilePatchImports(page, base, compare) {
    const more = page.getByRole("navigation", { name: "Workspace tools" })
        .getByRole("button", { name: "More", exact: true });
    const tools = page.getByRole("region", { name: "More tools" });
    const manager = page.getByRole("region", { name: "Patch manager" });
    const ready = () => page.locator(".playback-toolbar").getByRole("status")
        .filter({ hasText: /Ready/ }).waitFor({ timeout: 60000 });
    async function openManager() {
        if (!await tools.isVisible()) await more.click();
        await tools.getByRole("button", { name: "Patches", exact: true }).click();
        await manager.waitFor();
    }
    async function closeManager() {
        await manager.getByRole("button", { name: "Close", exact: true }).click();
        if (await tools.isVisible()) await more.click();
    }
    const rows = [];
    async function sample(name, document) {
        const json = JSON.stringify(document);
        const nodeCount = document.rootGraph.nodes.length;
        const connectionCount = document.rootGraph.connections.length;
        // Opening the patch manager refreshes its library asynchronously. A
        // visible panel is not necessarily ready: setInputFiles bypasses the
        // disabled-input actionability check, and RunAsync ignores busy events.
        await ready();
        const input = manager.locator('input[type="file"]:enabled');
        await input.waitFor({ state: "visible", timeout: 30000 });
        const previous = Number(await manager.getAttribute("data-patch-load-id"));
        const started = performance.now();
        await input.setInputFiles({
            name: name + "-" + rows.length + ".json", mimeType: "application/json", buffer: Buffer.from(json)
        });
        // Report explicit application rejection rather than hiding it behind a
        // timeout. Preserve the completion-ID assertion for every import.
        try {
            await page.waitForFunction(id => {
                const panel = document.querySelector(".patch-manager");
                return panel && (Number(panel.dataset.patchLoadId) > id ||
                    panel.querySelector('[role="alert"]'));
            }, previous, { timeout: 120000 });
        } catch (error) {
            const state = await manager.evaluate(panel => ({
                loadId: panel.dataset.patchLoadId,
                importDisabled: panel.querySelector('input[type="file"]')?.disabled,
                alerts: [...panel.querySelectorAll('[role="alert"]')].map(e => e.textContent),
                notices: [...panel.querySelectorAll(".workspace-notice")].map(e => e.textContent)
            })).catch(() => null);
            throw new Error("Patch import did not complete: " + name + " " + JSON.stringify(state), { cause: error });
        }
        const errors = await manager.getByRole("alert").allTextContents();
        assert.equal(errors.length, 0, "Import rejected for " + name + ": " + errors.join("; "));
        assert.ok(Number(await manager.getAttribute("data-patch-load-id")) > previous,
            "Import completion ID did not advance: " + name);
        await manager.getByText("Imported patch.", { exact: true }).waitFor();
        await ready();
        await page.locator(".canvas-count").filter({
            hasText: new RegExp("^" + nodeCount + " nodes · " + connectionCount + " connections$")
        }).waitFor({ timeout: 60000 });
        // A rendering opportunity, not a claim of measured compositor presentation.
        await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const wallMs = performance.now() - started;
        const stages = parseStages(await manager.getAttribute("data-patch-load-stages"));
        const row = { name, nodes: nodeCount, connections: connectionCount,
            parameters: document.rootGraph.nodes.reduce((n, node) => n + node.parameters.length, 0),
            bytes: Buffer.byteLength(json), sha256: createHash("sha256").update(json).digest("hex"),
            wallMs, stages };
        rows.push(row);
        console.log("PATCH LOAD PROFILE " + JSON.stringify(row));
        assert.equal(await page.getByRole("alert").count(), 0, await page.getByRole("alert").allTextContents());
    }

    await openManager();
    await sample("saved-smoke", base);
    // Inspect the user-facing report after a real stopped import. Refresh if
    // the initial asynchronous geometry setup has not completed yet.
    await manager.getByRole("button", { name: "Last load report", exact: true }).click();
    const report = manager.getByRole("textbox", { name: "Last load report" });
    let reportText = await report.inputValue();
    for (let i = 0; i < 50 && !/Initial canvas setup finished: [0-9.]+ ms/.test(reportText); i++) {
        await page.waitForTimeout(100);
        await manager.getByRole("button", { name: "Refresh load report", exact: true }).click();
        reportText = await report.inputValue();
    }
    assert.match(reportText, /Operation: JSON import/);
    assert.match(reportText, /Active canvas: 5 nodes, 4 connections/);
    assert.match(reportText, /Managed completion: [0-9.]+ ms/);
    assert.match(reportText, /First canvas render entered: [0-9.]+ ms/);
    assert.match(reportText, /Initial canvas setup finished: [0-9.]+ ms/);
    assert.match(reportText, /Initial canvas setup duration: [0-9.]+ ms/);
    console.log("PATCH LOAD USER REPORT " + JSON.stringify(reportText));
    // Named open uses the same workspace boundary but a different source stage.
    await manager.getByLabel("Patch name", { exact: true }).fill("load-profile-smoke");
    await manager.getByRole("button", { name: "Save as", exact: true }).click();
    await manager.getByText("Saved load-profile-smoke.", { exact: true }).waitFor();
    await manager.getByRole("button", { name: "Open patch", exact: true }).click();
    await manager.getByText("Opened load-profile-smoke.", { exact: true }).waitFor();
    await manager.getByRole("button", { name: "Last load report", exact: true }).click();
    const namedReport = await report.inputValue();
    assert.match(namedReport, /Operation: Saved patch open/);
    assert.match(namedReport, /named-read-deserialize=/);
    assert.doesNotMatch(namedReport, /file-read=/);
    await manager.getByRole("button", { name: "Delete saved patch", exact: true }).click();
    await manager.getByText("Saved patch deleted; current workspace unchanged.", { exact: true }).waitFor();
    await closeManager();
    if (compare) {
        // Use an actual native node prototype, not a guessed schema. No musical
        // content, new fixture exporter, or recurring expensive benchmark.
        const sequencer = await obtainSequencer(page);
        const oscillator = base.rootGraph.nodes.find(node => node.typeKey === "generator.oscillator");
        assert.ok(oscillator);
        assert.ok(sequencer.parameters.length > oscillator.parameters.length);
        const shared = structuredClone(base);
        appendCopies(shared, oscillator, 41, 0);
        const light = structuredClone(shared);
        const heavy = structuredClone(shared);
        appendCopies(light, oscillator, 7, 41);
        appendCopies(heavy, sequencer, 7, 41);
        assert.equal(light.rootGraph.nodes.length, 53);
        assert.equal(heavy.rootGraph.nodes.length, 53);
        await openManager();
        // Alternate ordering across repetitions; retain each sample, no CI speed gate.
        for (let i = 0; i < 3; i++) {
            for (const [name, fixture] of i % 2 === 0 ?
                [["control", light], ["sequencers", heavy]] : [["sequencers", heavy], ["control", light]])
                await sample(name, fixture);
        }
        await closeManager();
    }
    if (process.env.GITHUB_STEP_SUMMARY) {
        const keys = required;
        const header = ["Fixture", "Nodes", "Parameters", "Wall ms", ...keys];
        const body = rows.map(row => [row.name, row.nodes, row.parameters, row.wallMs.toFixed(2),
            ...keys.map(key => row.stages[key].toFixed(2))]);
        appendFileSync(process.env.GITHUB_STEP_SUMMARY,
            "\n### Stopped patch import (hosted Chromium; milliseconds)\n\n" +
            [header, header.map(() => "---"), ...body].map(row => "| " + row.join(" | ") + " |").join("\n") +
            "\n\nWall includes automation and two animation frames; stage timings end before final editor paint. No physical-device claim.\n");
    }
}
