import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hash, loadNativeRuntime, renderMaster, sampleBytes, validateManifest } from '../../scripts/native-patch-render.mjs';

const directory = process.env.ORBIT_GRAPH_PROBE_DIR;
const runtime = await loadNativeRuntime(process.env.ORBIT_FAUST_DIR);

async function fixture(name) {
    const manifest = JSON.parse(await readFile(join(directory, 'saved-probe-' + name + '.json'), 'utf8'));
    const raw = await readFile(join(directory, 'saved-probe-' + name + '.orbit2.json'));
    assert.equal(hash(raw), manifest.patchSha256);
    return manifest;
}

function rms(samples) {
    let squares = 0;
    for (const value of samples) squares += value * value;
    return Math.sqrt(squares / samples.length);
}

for (const rate of [44100, 48000]) {
    test('Saved sine renders with stable state and bounded output at ' + rate, async () => {
        const manifest = await fixture('sine');
        const options = { rate, seconds: 1.001 };
        const a = await renderMaster(manifest, runtime, { ...options, chunkFrames: 128 });
        const b = await renderMaster(manifest, runtime, { ...options, chunkFrames: 4096 });
        assert.deepEqual(a.samples, b.samples);
        assert.equal(a.samples.length, Math.round(options.seconds * rate));
        assert.equal(a.report.processedFrames % 128, 0);
        assert.equal(a.report.paddingFrames, a.report.processedFrames - a.samples.length);
        assert.equal(sampleBytes(a.samples).length, a.samples.length * 4);
        const steady = a.samples.subarray(Math.floor(rate / 2));
        assert.ok(Math.abs(rms(steady) - .2 / Math.sqrt(2)) < .01);
        let crossings = 0;
        for (let i = 1; i < steady.length; i++)
            if (steady[i - 1] <= 0 && steady[i] > 0) crossings++;
        assert.ok(Math.abs(crossings * rate / steady.length - 440) < 3);
    });

    test('Saved looping Notes at 96 BPM preserve scheduler and DSP across chunks at ' + rate, async () => {
        const manifest = await fixture('notes');
        assert.equal(manifest.rhythmicInputs.length, 1);
        assert.equal(manifest.beatsPerMinute, 96);
        const a = await renderMaster(manifest, runtime, { rate, seconds: 2, chunkFrames: 128 });
        const b = await renderMaster(manifest, runtime, { rate, seconds: 2, chunkFrames: 4096 });
        assert.deepEqual(a.samples, b.samples);
        const window = (start, end) => a.samples.subarray(Math.floor(start * rate), Math.floor(end * rate));
        assert.ok(rms(window(.03, .12)) > .02, 'first note sounds');
        assert.ok(rms(window(.35, .45)) < .005, 'rest remains quiet');
        assert.ok(rms(window(.59, .70)) > .02, 'shifted second note sounds');
        assert.ok(rms(window(1.28, 1.37)) > .02, 'loop wraps');
    });
}

test('Reject incompatible manifest, tampered source and oversized requests', async () => {
    const manifest = await fixture('sine');
    assert.throws(() => validateManifest({ ...manifest, transportInputChannels: 1 }), /unsupported/);
    assert.throws(() => validateManifest({ ...manifest, source: manifest.source + ' ' }), /unsupported/);
    await assert.rejects(renderMaster(manifest, runtime, { seconds: 21 }), /1–20/);
    await assert.rejects(renderMaster(manifest, runtime, { rate: 96000 }), /44.1/);
    await assert.rejects(renderMaster(manifest, runtime, { chunkFrames: 129 }), /128-aligned/);
});
