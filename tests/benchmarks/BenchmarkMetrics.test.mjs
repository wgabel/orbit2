import test from "node:test";
import assert from "node:assert/strict";
import { summarize, throughput, inspectOutput } from "../../scripts/benchmark-metrics.mjs";
import { summarizeTrials, selectedProfiles, inspectRawSignal } from "../../scripts/measure-native-patch-render.mjs";

test("summaries preserve repeats and use nearest-rank p95 and an actual median", () => {
    assert.deepEqual(summarize([5, 1, 3, 2]), { count: 4, min: 1, median: 2.5, p95: 5, max: 5, samples: [5, 1, 3, 2] });
    assert.throws(() => summarize([]));
    assert.throws(() => summarize([NaN]));
});
test("offline ratio and inverse have explicit units, with no CPU load inference", () => {
    assert.deepEqual(throughput(480000, 48000, 500), { audioSeconds: 10, offlineRealtimeFactor: .05, throughputTimesRealtime: 20, framesPerWallSecond: 960000 });
    assert.throws(() => throughput(480000, 48000, 0));
});
test("output validity checks bounds, active taps and inactive taps", () => {
    const master = Float32Array.of(.125, -.125);
    const tap = Float32Array.of(.5, -.5);
    const idle = new Float32Array(2);
    assert.deepEqual(inspectOutput([master, tap, idle], 2, 3, .55, 1), [{ peak: .125, rms: .125 }, { peak: .5, rms: .5 }, { peak: 0, rms: 0 }]);
    assert.throws(() => inspectOutput([master, idle], 2, 2, .55, 1));
    assert.throws(() => inspectOutput([master, tap], 2, 2, .55, 0));
    assert.throws(() => inspectOutput([idle], 2, 1, .55, 0));
    assert.throws(() => inspectOutput([Float32Array.of(1, -1)], 2, 1, .55, 0));
    assert.throws(() => inspectOutput([Float32Array.of(NaN, 0)], 2, 1, .55, 0));
    assert.throws(() => inspectOutput([master], 1, 1, .55, 0));
});

test("saved-patch measurements distinguish full requests, processing and unavailable stages", () => {
    const make = ms => ({ frames: 48000, sampleRateHz: 48000,
        patchSha256: "patch", sourceSha256: "source", sampleSha256: "samples", tapSampleSha256: null,
        sampleBytes: 192000, tapSampleBytes: 0,
        requestWallMs: ms, renderIncludingSchedulingAndCopyMs: 40, dspRenderMs: 20,
        nodePeakRssKiB: 4096, nativePeakBeforeSerializationBytes: null });
    const trials = [make(90), make(110), make(100)];
    const result = summarizeTrials(trials);
    assert.equal(result.requestThroughput.throughputTimesRealtime, 10);
    assert.equal(result.processingThroughput.throughputTimesRealtime, 25);
    assert.equal(result.vendorRenderThroughput.throughputTimesRealtime, 50);
    assert.equal(result.timings.requestWallMs.min, 90);
    assert.equal(result.timings.requestWallMs.max, 110);
    assert.equal(result.timings.nativeExportWallMs, null);
    assert.equal(result.maxNativePeakBeforeSerializationBytes, null);
    assert.equal(result.maxNodePeakRssKiB, 4096);
    assert.throws(() => summarizeTrials([trials[0], trials[1], { ...trials[2], sampleSha256: "different" }]), /Mismatched/);
    assert.throws(() => summarizeTrials(trials.map(t => ({ ...t, sampleBytes: 0 }))), /byte counts/);
    assert.throws(() => summarizeTrials(trials.map(t => ({ ...t, nodePeakRssKiB: NaN }))), /memory/);
    assert.throws(() => summarizeTrials(trials.map(t => ({ ...t, requestWallMs: undefined }))), /timings/);
});

test("reference measurement selects only the paired saved patch and keeps default fixtures", () => {
    assert.deepEqual(selectedProfiles(false), ['sine', 'notes', 'context', 'context-tap']);
    assert.deepEqual(selectedProfiles(true), ['iron-tide', 'iron-tide-tap']);
    const bytes = Buffer.alloc(16);
    [0, -.5, .5, 1.5].forEach((value, i) => bytes.writeFloatLE(value, i * 4));
    assert.deepEqual(inspectRawSignal(bytes, 4), { peak: 1.5, rms: Math.sqrt(2.75 / 4), aboveUnitSampleCount: 1 });
    assert.throws(() => inspectRawSignal(bytes, 3), /length/);
    bytes.writeFloatLE(NaN, 0);
    assert.throws(() => inspectRawSignal(bytes, 4), /Non-finite/);
});
