import test from "node:test";
import assert from "node:assert/strict";
import { spectrumPath } from "../../src/Orbit.UI/wwwroot/js/eqSpectrumView.js";
import { SpectrumAnalyzer } from "../../src/Orbit.UI/wwwroot/js/spectrumAnalysis.js";

test("EQ spectrum aligns 20 Hz, 200 Hz, 2 kHz and 20 kHz to the same logarithmic plot", () => {
    const decibels = new Float64Array(20001).fill(-Infinity);
    for (const [frequency, db] of [[20, 0], [200, -25], [2000, -50], [20000, -75]]) decibels[frequency] = db;
    const trace = spectrumPath({ decibels, binWidth: 1 }, 20000, false);
    for (const point of ["M0 0", "L100 40", "L200 80", "L300 120"]) assert.ok(trace.includes(point), point);
    assert.ok(trace.split(" ").length <= 602, "At most one peak per column");
});

test("measured FFT peak appears at the EQ frequency, using independent calibrated dBFS", () => {
    for (const rate of [44100, 48000]) {
        const size = 8192, bin = 100, hz = bin * rate / size;
        const samples = Float32Array.from({ length: size }, (_, i) => 0.1 * Math.sin(2 * Math.PI * bin * i / size));
        const spectrum = new SpectrumAnalyzer(size).analyze(samples, rate, 1);
        const x = Math.round(300 * Math.log(hz / 20) / Math.log(1000));
        assert.ok(spectrumPath(spectrum, 20000, false).includes("L" + x + " 32"));
    }
});

test("filled input and outline output clip to the fixed display range and exclude out-of-range bins", () => {
    const spectrum = { decibels: Float64Array.from([0, 12, -Infinity, -120, 0]), binWidth: 20 };
    assert.equal(spectrumPath(spectrum, 60, false), "M0 0 L189 160 L300 160");
    assert.equal(spectrumPath(spectrum, 60, true), "M0 0 L189 160 L300 160 L300 160 L0 160 Z");
    assert.equal(spectrumPath(null, 20000, true), "");
});
