import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { hash, loadNativeRuntime, renderMaster, sampleBytes, validateManifest, resolveInitialControls } from '../../scripts/native-patch-render.mjs';

const directory = process.env.ORBIT_GRAPH_PROBE_DIR;
const runtime = await loadNativeRuntime(process.env.ORBIT_FAUST_DIR);

async function fixture(name) {
    const manifest = JSON.parse(await readFile(join(directory, 'saved-probe-' + name + '.json'), 'utf8'));
    const raw = await readFile(join(directory, 'saved-probe-' + name.replace(/-tap$/, '') + '.orbit2.json'));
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

for (const rate of [44100, 48000]) {
    test('Native phase-only and reset input order at ' + rate, async () => {
        const phase = await fixture('phase');
        assert.deepEqual(phase.transportInputNames, ['orbit_beat']);
        const rendered = await renderMaster(phase, runtime, { rate, seconds: 2 });
        assert.ok(rms(rendered.samples) > .1);
        // 96 BPM: one quarter note = .625 s, three complete cycles in 1.875 s.
        const first = Math.round(.2 * rate), next = Math.round(.825 * rate);
        assert.ok(Math.abs(rendered.samples[first] - rendered.samples[next]) < .001);
        const clock = await fixture('clock-tap');
        assert.deepEqual(clock.transportInputNames, ['orbit_beat', 'orbit_reset']);
        assert.equal(clock.tap.signalType, 'Clock');
        const mono = await renderMaster(await fixture('clock'), runtime, { rate, seconds: 2 });
        const observed = await renderMaster(clock, runtime, { rate, seconds: 2, chunkFrames: 128 });
        const large = await renderMaster(clock, runtime, { rate, seconds: 2, chunkFrames: 4096 });
        assert.deepEqual(observed.samples, mono.samples);
        assert.deepEqual(observed.samples, large.samples);
        assert.deepEqual(observed.tapSamples, large.tapSamples);
        const pulses = [...observed.tapSamples.keys()].filter(i => observed.tapSamples[i] > .5);
        assert.equal(pulses.length, 6);
        for (let i = 0; i < pulses.length; i++)
            assert.ok(Math.abs(pulses[i] - (i + 1) * .3125 * rate) <= 1);
    });

    test('Free-seconds saved notes retain independent timing at ' + rate, async () => {
        const manifest = await fixture('free');
        assert.equal(manifest.rhythmicInputs[0].pattern.free, true);
        const a = await renderMaster(manifest, runtime, { rate, seconds: 1.1, chunkFrames: 128 });
        const b = await renderMaster(manifest, runtime, { rate, seconds: 1.1 });
        assert.deepEqual(a.samples, b.samples);
        const window = (start, end) => a.samples.subarray(Math.floor(start * rate), Math.floor(end * rate));
        assert.ok(rms(window(.03, .07)) > .02);
        assert.ok(rms(window(.22, .30)) < .005);
        assert.ok(rms(window(.38, .44)) > .02);
        assert.ok(rms(window(.82, .88)) > .02);
    });

    test('Nested voice tap preserves master and delay state at ' + rate, async () => {
        const monoManifest = await fixture('context');
        const observedManifest = await fixture('context-tap');
        assert.notEqual(observedManifest.tap.graphId, observedManifest.graphId);
        assert.equal(observedManifest.tap.direction, 'Output');
        assert.equal(observedManifest.tap.signalType, 'Audio');
        const mono = await renderMaster(monoManifest, runtime, { rate, seconds: 2 });
        const small = await renderMaster(observedManifest, runtime, { rate, seconds: 2, chunkFrames: 128 });
        const large = await renderMaster(observedManifest, runtime, { rate, seconds: 2, chunkFrames: 4096 });
        assert.deepEqual(mono.samples, small.samples);
        assert.deepEqual(small.samples, large.samples);
        assert.deepEqual(small.tapSamples, large.tapSamples);
        // Observe timings on the already-required technical fixture, not a
        // separate CI benchmark or performance threshold.
        for (const key of ['compileMs', 'instanceCreationMs', 'controlBindingMs', 'schedulingMs',
            'dspRenderMs', 'validationAndCopyMs', 'renderIncludingSchedulingAndCopyMs'])
            assert.ok(Number.isFinite(large.report[key]) && large.report[key] >= 0, key);
        assert.ok(Number.isFinite(observedManifest.nativeExportMetrics?.readAndRestoreMs));
        console.log('NATIVE SAMPLE FIXTURE TIMING ' + JSON.stringify({ rate, frames: large.report.frames,
            nativeExport: observedManifest.nativeExportMetrics, render: large.report,
            nodeProcessPeakRssKiB: process.resourceUsage().maxRSS,
            scope: 'single context fixture; shared test process; not complete request timing' }));
        assert.equal(small.tapSamples.length, small.samples.length);
        const slice = (data, start, end) => data.subarray(Math.floor(rate * start), Math.floor(rate * end));
        assert.ok(rms(slice(small.tapSamples, .03, .12)) > .02, 'dry note');
        assert.ok(rms(slice(small.tapSamples, .35, .43)) < .005, 'dry rest');
        assert.ok(rms(slice(small.samples, .35, .43)) > .01, 'delay tail during dry rest');
        assert.notEqual(hash(sampleBytes(small.samples)), hash(sampleBytes(small.tapSamples)));
    });
}

test('Reject incompatible manifest, tampered source and oversized requests', async () => {
    const manifest = await fixture('sine');
    assert.throws(() => validateManifest({ ...manifest, transportInputChannels: 1 }), /unsupported/);
    assert.throws(() => validateManifest({ ...manifest, transportInputChannels: 1, transportInputNames: ['orbit_reset'] }), /unsupported/);
    const tapped = await fixture('context-tap');
    assert.throws(() => validateManifest({ ...tapped, tap: { ...tapped.tap, selectionToken: 0 } }), /unsupported/);
    assert.throws(() => validateManifest({ ...tapped, outputChannels: 1 }), /unsupported/);
    assert.throws(() => validateManifest({ ...tapped, tap: { ...tapped.tap, signalType: 'unknown' } }), /unsupported/);
    assert.throws(() => validateManifest({ ...manifest, source: manifest.source + ' ' }), /unsupported/);
    await assert.rejects(renderMaster(manifest, runtime, { seconds: 21 }), /1–20/);
    await assert.rejects(renderMaster(manifest, runtime, { rate: 96000 }), /44.1/);
    await assert.rejects(renderMaster(manifest, runtime, { chunkFrames: 129 }), /128-aligned/);
});

test('Native initialization distinguishes declared optimized-away controls from invalid bindings', () => {
    const manifest = { source: 'unused = hslider("unused", 0, 0, 1, .001);', values: { used: .5, unused: .2 } };
    assert.deepEqual(resolveInitialControls(manifest, ['/Orbit/used']),
        { writes: [['/Orbit/used', .5]], optimizedAwayControls: ['unused'] });
    assert.throws(() => resolveInitialControls(manifest, ['/Orbit/used', '/Other/used']), /ambiguous/);
    assert.throws(() => resolveInitialControls({ ...manifest, values: { unknown: 1 } }, []), /Missing/);
});

for (const rate of [44100, 48000]) {
    test('Saved pitch and trigger route renders with pruned unused velocity control at ' + rate, async () => {
        const manifest = await fixture('pruned');
        const raw = JSON.parse(await readFile(join(directory, 'saved-probe-pruned.orbit2.json'), 'utf8'));
        const seq = raw.rootGraph.nodes.find(node => node.typeKey === 'generator.note-sequencer');
        const velocity = seq.parameters.find(parameter => parameter.key === 'pattern-velocity');
        const control = 'p_' + seq.id.replaceAll('-', '') + '_' + velocity.id.replaceAll('-', '');
        assert.ok(Object.hasOwn(manifest.values, control), 'native declared velocity control');
        const a = await renderMaster(manifest, runtime, { rate, seconds: 1 });
        assert.ok(a.report.optimizedAwayControls.includes(control), 'unused velocity must be reported as pruned');
        assert.ok(rms(a.samples) > .005, 'pitch and trigger still produce audio');
    });
}
