// Opt-in developer measurement of the actual saved-patch export/render path.
// Build the existing Audio Probe once and generate its fixed fixtures first.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { arch, cpus, platform, release, totalmem } from 'node:os';
import { summarize, throughput } from './benchmark-metrics.mjs';
import { hash, loadNativeRuntime, renderMaster, sampleBytes, validateManifest } from './native-patch-render.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const probe = join(root, 'tests/Orbit.Audio.Probe/Orbit.Audio.Probe.csproj');
const renderer = join(root, 'scripts/native-patch-render.mjs');
const profiles = ['sine', 'notes', 'context', 'context-tap'];

function checkedCommand(executable, args) {
    const start = performance.now();
    const result = spawnSync(executable, args, { cwd: root, encoding: 'utf8',
        timeout: 120000, maxBuffer: 1024 * 1024, windowsHide: true });
    if (result.error || result.status !== 0)
        throw new Error('Native command failed: ' + executable + ' ' + (result.error?.message ?? result.stderr ?? result.status));
    return performance.now() - start;
}

export function summarizeTrials(trials) {
    assert.ok(trials.length >= 3, 'At least three trials required');
    const first = trials[0];
    assert.ok(trials.every(t => Number.isSafeInteger(t.nodePeakRssKiB) && t.nodePeakRssKiB > 0),
        'Missing Node memory observation');
    const nativePeaks = trials.map(t => t.nativePeakBeforeSerializationBytes);
    assert.ok(nativePeaks.every(value => value == null) ||
        nativePeaks.every(value => Number.isSafeInteger(value) && value > 0), 'Invalid native memory observation');
    assert.ok(trials.every(t => t.frames === first.frames && t.sampleRateHz === first.sampleRateHz &&
        t.patchSha256 === first.patchSha256 && t.sourceSha256 === first.sourceSha256 &&
        t.sampleSha256 === first.sampleSha256 && t.tapSampleSha256 === first.tapSampleSha256 &&
        t.sampleBytes === first.sampleBytes && t.tapSampleBytes === first.tapSampleBytes),
        'Mismatched identities, samples or frame counts across trials');
    assert.ok(trials.every(t => t.sampleBytes === t.frames * 4 &&
        (t.tapSampleBytes === 0 || t.tapSampleBytes === t.frames * 4)), 'Wrong raw byte counts');
    const timings = {};
    for (const key of ['nativeExportWallMs', 'nativeReadAndRestoreMs', 'nativeGraphCompileMs',
        'nodeRenderProcessWallMs', 'runtimeInitializationMs', 'compileMs', 'instanceCreationMs',
        'controlBindingMs', 'schedulingMs', 'dspRenderMs', 'validationAndCopyMs',
        'renderIncludingSchedulingAndCopyMs', 'encodingAndHashMs', 'sampleFileWriteMs', 'requestWallMs']) {
        const values = trials.map(t => t[key]);
        assert.ok(values.every(value => value == null) || values.every(value => Number.isFinite(value) && value >= 0),
            'Missing or invalid timing: ' + key);
        timings[key] = values[0] == null ? null : summarize(values);
    }
    assert.ok(timings.requestWallMs && timings.renderIncludingSchedulingAndCopyMs && timings.dspRenderMs,
        'Required processing and request timings missing');
    const request = timings.requestWallMs.median;
    const processing = timings.renderIncludingSchedulingAndCopyMs.median;
    const dsp = timings.dspRenderMs.median;
    return {
        frames: first.frames, sampleRateHz: first.sampleRateHz, patchSha256: first.patchSha256,
        sourceSha256: first.sourceSha256, sampleSha256: first.sampleSha256, tapSampleSha256: first.tapSampleSha256,
        sampleBytes: first.sampleBytes, tapSampleBytes: first.tapSampleBytes,
        timings,
        requestThroughput: throughput(first.frames, first.sampleRateHz, request),
        processingThroughput: throughput(first.frames, first.sampleRateHz, processing),
        vendorRenderThroughput: throughput(first.frames, first.sampleRateHz, dsp),
        // Process high-water marks, not per-request allocations or a combined RSS.
        maxNodePeakRssKiB: Math.max(...trials.map(t => t.nodePeakRssKiB)),
        maxNativePeakBeforeSerializationBytes: first.nativePeakBeforeSerializationBytes == null ? null :
            Math.max(...trials.map(t => t.nativePeakBeforeSerializationBytes))
    };
}

function row(report, extra) {
    const native = report.nativeExportMetrics;
    return {
        ...report,
        nativeReadAndRestoreMs: native?.readAndRestoreMs ?? null,
        nativeGraphCompileMs: native?.graphCompileMs ?? null,
        nativePeakBeforeSerializationBytes: native?.peakWorkingSetBeforeSerializationBytes ?? null,
        ...extra
    };
}

async function main() {
    const [fixtureDirectory, outputDirectory, rateArg = '48000', secondsArg = '20', repeatArg = '3', ...extra] = process.argv.slice(2);
    const rate = Number(rateArg), seconds = Number(secondsArg), repeats = Number(repeatArg);
    assert.ok(fixtureDirectory && outputDirectory && !extra.length && [44100, 48000].includes(rate) &&
        Number.isFinite(seconds) && seconds >= 1 && seconds <= 20 && Number.isInteger(repeats) && repeats >= 3 && repeats <= 5,
        'Usage: node scripts/measure-native-patch-render.mjs <fixture-dir> <new-output-dir> [44100|48000] [1–20 seconds] [3–5 repeats]');
    assert.ok(process.env.ORBIT_FAUST_DIR, 'Set ORBIT_FAUST_DIR to pinned Faust WASM');
    const fixtures = resolve(fixtureDirectory), output = resolve(outputDirectory);
    await mkdir(output);
    const settings = { rate, seconds };
    const rows = [];
    // Cold requests use fresh native exporter and Node processes. OS file
    // caches may be warm; no claim about cold disk or installed SDK builds.
    for (const id of profiles) {
        const name = id.replace(/-tap$/, '');
        const patch = join(fixtures, 'saved-probe-' + name + '.orbit2.json');
        const reference = JSON.parse(await readFile(join(fixtures, 'saved-probe-' + id + '.json'), 'utf8'));
        validateManifest(reference);
        const patchHash = hash(await readFile(patch));
        assert.equal(reference.patchSha256, patchHash);
        assert.equal(Boolean(reference.tap), id.endsWith('-tap'));
        const cold = [];
        for (let n = 0; n < repeats; n++) {
            const trialDirectory = join(output, id + '-cold-' + n);
            await mkdir(trialDirectory);
            const manifestPath = join(trialDirectory, 'manifest.json');
            const args = ['run', '--project', probe, '--configuration', 'Release', '--no-build',
                '--', '--export-saved-patch', patch, manifestPath];
            if (reference.tap) {
                const tap = reference.tap;
                args.push('--tap', tap.graphId, tap.nodeId, tap.portId, tap.direction.toLowerCase());
            }
            const start = performance.now();
            const nativeExportWallMs = checkedCommand('dotnet', args);
            const actual = JSON.parse(await readFile(manifestPath, 'utf8'));
            validateManifest(actual);
            assert.equal(actual.patchSha256, patchHash);
            assert.equal(actual.sourceSha256, reference.sourceSha256, 'Rebuild probe and regenerate matching fixtures');
            const sampleDirectory = join(trialDirectory, 'samples');
            const nodeRenderProcessWallMs = checkedCommand(process.execPath, [renderer, manifestPath, sampleDirectory,
                String(rate), String(seconds)]);
            const requestWallMs = performance.now() - start;
            const report = JSON.parse(await readFile(join(sampleDirectory, 'report.json'), 'utf8'));
            assert.equal(report.sourceSha256, actual.sourceSha256);
            assert.ok(report.nativeExportMetrics && Number.isFinite(report.nativeExportMetrics.readAndRestoreMs),
                'Rebuild probe to include native export metrics');
            assert.equal(report.patchSha256, patchHash);
            assert.equal(report.frames, Math.round(seconds * rate));
            assert.equal(report.sampleRateHz, rate);
            const bytes = await readFile(join(sampleDirectory, 'master.f32'));
            assert.equal(bytes.length, report.sampleBytes);
            assert.equal(hash(bytes), report.sampleSha256);
            if (actual.tap) {
                const tapBytes = await readFile(join(sampleDirectory, 'tap.f32'));
                assert.equal(tapBytes.length, report.tapSampleBytes);
                assert.equal(hash(tapBytes), report.tapSampleSha256);
            }
            cold.push(row(report, { nativeExportWallMs, nodeRenderProcessWallMs, requestWallMs,
                nodePeakRssKiB: report.nodePeakRssThroughSampleWriteKiB }));
        }
        const coldSummary = summarizeTrials(cold);

        // A separate runtime per profile; one unmeasured priming request,
        // then fresh DSP instances with the same already-loaded runtime.
        // No native restore or filesystem sample writes in this warm mode.
        const initStart = performance.now();
        const runtime = await loadNativeRuntime(process.env.ORBIT_FAUST_DIR);
        const warmRuntimeInitializationMs = performance.now() - initStart;
        await renderMaster(reference, runtime, settings);
        const warm = [];
        for (let n = 0; n < repeats; n++) {
            const start = performance.now();
            const { samples, tapSamples, report } = await renderMaster(reference, runtime, settings);
            const encodingStart = performance.now();
            const bytes = sampleBytes(samples);
            const tapBytes = tapSamples ? sampleBytes(tapSamples) : null;
            const sampleSha256 = hash(bytes), tapSampleSha256 = tapBytes ? hash(tapBytes) : null;
            const encodingAndHashMs = performance.now() - encodingStart;
            const requestWallMs = performance.now() - start;
            warm.push(row(report, { sampleSha256, tapSampleSha256, sampleBytes: bytes.length,
                tapSampleBytes: tapBytes?.length ?? 0, requestWallMs, encodingAndHashMs,
                nodePeakRssKiB: process.resourceUsage().maxRSS }));
        }
        const warmSummary = summarizeTrials(warm);
        assert.equal(coldSummary.sampleSha256, warmSummary.sampleSha256);
        assert.equal(coldSummary.tapSampleSha256, warmSummary.tapSampleSha256);
        rows.push({ id, cold, coldSummary, warm, warmSummary, warmRuntimeInitializationMs });
        console.log(id + ': cold ' + coldSummary.requestThroughput.throughputTimesRealtime.toFixed(2) +
            'x, warm ' + warmSummary.requestThroughput.throughputTimesRealtime.toFixed(2) + 'x realtime');
    }
    const mono = rows.find(row => row.id === 'context');
    const tap = rows.find(row => row.id === 'context-tap');
    assert.equal(mono.coldSummary.patchSha256, tap.coldSummary.patchSha256);
    assert.equal(mono.coldSummary.sampleSha256, tap.coldSummary.sampleSha256, 'Context capture changed master');
    const result = { schemaVersion: 1, kind: 'saved-patch-native-feasibility', settings, repeats,
        revision: process.env.ORBIT_REVISION ?? process.env.GITHUB_SHA ?? null,
        environment: { node: process.version, platform: platform(), release: release(), arch: arch(),
            cpu: cpus()[0]?.model ?? null, logicalCpus: cpus().length, ramBytes: totalmem() },
        scopes: { cold: 'Fresh exporter and Node process, native restore through raw sample/report file writes; excludes verification reads and tool build',
            warm: 'Already loaded and primed runtime, fresh DSP instance, includes encoding/hash; excludes export/startup and file writes',
            vendorRender: 'Offline processor render call includes vendor allocation/copying; not DSP kernel-only timing',
            memory: 'Node process lifetime peak RSS; native peak working set sampled before manifest serialization; warm process high-water marks may include previous profiles; not combined peak' },
        pairedMasterIdentical: true, rows };
    await writeFile(join(output, 'feasibility.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
