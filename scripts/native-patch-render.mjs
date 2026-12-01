// Optional developer-only native master/context renderer. No Python kit or UI dependency.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beatAtFrame, positionAtFrame } from '../src/Orbit.Infrastructure/wwwroot/audio/Components/TransportPhase.js';
import { PitchPatternScheduler, validPitchPattern } from '../src/Orbit.Infrastructure/wwwroot/audio/Components/PitchPatternScheduler.js';

const QUANTUM = 128;
const MAX_CHUNK = 4096;
export const hash = data => createHash('sha256').update(data).digest('hex');

function validLayout(manifest) {
    const names = manifest.transportInputNames;
    return Array.isArray(names) && names.length === manifest.transportInputChannels &&
        names.length <= 2 && (names.length === 0 || names[0] === 'orbit_beat') &&
        (names.length !== 2 || names[1] === 'orbit_reset');
}

function validTap(manifest) {
    const tap = manifest.tap;
    if (manifest.outputChannels === 1) return tap === null;
    return manifest.outputChannels === 2 && tap && tap.channel === 1 &&
        ['graphId', 'nodeId', 'portId'].every(key => typeof tap[key] === 'string' && tap[key].length > 0) &&
        ['Input', 'Output'].includes(tap.direction) &&
        ['Audio', 'Modulation', 'Trigger', 'Gate', 'Clock'].includes(tap.signalType) &&
        Number.isSafeInteger(tap.selectorId) && tap.selectorId > 0 &&
        Number.isSafeInteger(tap.selectorCount) && tap.selectorCount >= tap.selectorId &&
        tap.selectionToken === tap.selectorCount + 1 + tap.selectorId &&
        tap.selectionToken <= 16777215;
}

export function validateManifest(manifest) {
    if (manifest?.schemaVersion !== 2 || !validTap(manifest) || !validLayout(manifest) ||
        manifest.outputPlacement !== 'preEnvelopeMaster' ||
        typeof manifest.source !== 'string' || hash(manifest.source) !== manifest.sourceSha256 ||
        !/^[a-f0-9]{64}$/.test(manifest.patchSha256) ||
        !Number.isFinite(manifest.beatsPerMinute) || manifest.beatsPerMinute < 20 || manifest.beatsPerMinute > 300 ||
        !Array.isArray(manifest.rhythmicInputs) || manifest.rhythmicInputs.length > 30 ||
        manifest.rhythmicInputs.some(lane => !lane.isPitch || lane.isNote || lane.initialAction !== 0 ||
            !validPitchPattern(lane.pattern) || !lane.pattern.loop) ||
        !manifest.values || typeof manifest.values !== 'object' || Array.isArray(manifest.values) ||
        Object.values(manifest.values).some(value => !Number.isFinite(value)))
        throw new Error('Invalid or unsupported native sample manifest.');
}

export async function loadNativeRuntime(directory) {
    if (!directory) throw new Error('Set ORBIT_FAUST_DIR to the existing pinned Faust WASM distribution.');
    const root = resolve(directory);
    const metadata = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'));
    if (metadata.name !== '@grame/faustwasm' || metadata.version !== '0.19.0')
        throw new Error('Expected @grame/faustwasm@0.19.0.');
    const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator } =
        await import(pathToFileURL(join(root, 'dist/esm/index.js')));
    const compiler = new FaustCompiler(new LibFaust(await instantiateFaustModuleFromFile(join(root, 'libfaust-wasm/libfaust-wasm.js'))));
    return {
        version: metadata.version,
        async compile(source) {
            const factory = await compiler.createMonoDSPFactory('OrbitGraph', source, '');
            if (!factory) throw new Error('Native Faust compilation failed.');
            return async rate => new FaustMonoDspGenerator().createOfflineProcessor(rate, QUANTUM, { ...factory, soundfiles: {} });
        }
    };
}

function clockBlock(anchor, firstFrame, count, rate) {
    const clock = Array.from({ length: 7 }, () => new Float32Array(count));
    for (let i = 0; i < count; i++) {
        const frame = firstFrame + i;
        const { beat, seconds } = positionAtFrame(anchor, frame, rate);
        clock[0][i] = beatAtFrame(anchor, frame, rate);
        clock[1][i] = frame === 0 ? 1 : 0;
        clock[2][i] = Math.floor(beat);
        clock[3][i] = beat - Math.floor(beat);
        clock[4][i] = Math.floor(seconds);
        clock[5][i] = seconds - Math.floor(seconds);
        clock[6][i] = 0;
    }
    return clock;
}

// Faust can eliminate declared controls whose signals never reach an output.
// Match browser initialization semantics, but require proof of a native source
// declaration for an omitted value and retain the omission in the report.
export function resolveInitialControls(manifest, paths) {
    const writes = [], optimizedAwayControls = [];
    for (const [key, value] of Object.entries(manifest.values)) {
        const matches = paths.filter(path => path.endsWith('/' + key));
        if (matches.length === 0 && /^[A-Za-z0-9_]+$/.test(key) &&
            manifest.source.includes('hslider("' + key + '",')) {
            optimizedAwayControls.push(key);
            continue;
        }
        if (matches.length !== 1) throw new Error('Missing or ambiguous native control: ' + key);
        writes.push([matches[0], value]);
    }
    return { writes, optimizedAwayControls: optimizedAwayControls.sort() };
}

/** One continuous fresh native DSP state and one scheduler per saved lane. */
export async function renderMaster(manifest, runtime, { rate = 48000, seconds = 2, chunkFrames = MAX_CHUNK } = {}) {
    validateManifest(manifest);
    if (![44100, 48000].includes(rate) || !Number.isFinite(seconds) || seconds < 1 || seconds > 20 ||
        !Number.isInteger(chunkFrames) || chunkFrames < QUANTUM || chunkFrames > MAX_CHUNK || chunkFrames % QUANTUM !== 0)
        throw new Error('Use 44.1/48 kHz, 1–20 seconds and 128-aligned chunks up to 4096 frames.');
    const frames = Math.round(seconds * rate);
    const processedFrames = Math.ceil(frames / QUANTUM) * QUANTUM;
    const start = performance.now();
    const createProcessor = await runtime.compile(manifest.source);
    const compileMs = performance.now() - start;
    const instanceStart = performance.now();
    const processor = await createProcessor(rate);
    const instanceCreationMs = performance.now() - instanceStart;
    if (!processor) throw new Error('Native offline processor creation failed.');
    const bindStart = performance.now();
    const paths = processor.getParams();
    const { writes, optimizedAwayControls } = resolveInitialControls(manifest, paths);
    for (const [path, value] of writes) processor.setParamValue(path, value);
    const tempoPaths = paths.filter(path => path.endsWith('/orbit_tempo'));
    if (tempoPaths.length > 1) throw new Error('Ambiguous native tempo control.');
    if (tempoPaths.length === 1) processor.setParamValue(tempoPaths[0], manifest.beatsPerMinute);
    if (manifest.tap) {
        const matches = paths.filter(path => path.endsWith('/orbit_tap_select_1'));
        if (matches.length !== 1) throw new Error('Missing or ambiguous native tap selector.');
        processor.setParamValue(matches[0], manifest.tap.selectionToken);
    }
    const controlBindingMs = performance.now() - bindStart;
    const schedulers = manifest.rhythmicInputs.map(lane => new PitchPatternScheduler(lane.pattern));
    const anchor = { beat: 0, absoluteBeat: 0, seconds: 0, frame: 0, sampleRate: rate,
        beatsPerMinute: manifest.beatsPerMinute, isPlaying: true, resetGeneration: 0 };
    const captured = Array.from({ length: manifest.outputChannels }, () => new Float32Array(frames));
    let schedulingMs = 0, dspRenderMs = 0, validationAndCopyMs = 0;
    const renderStart = performance.now();
    for (let first = 0; first < processedFrames; first += chunkFrames) {
        const count = Math.min(chunkFrames, processedFrames - first);
        const scheduleStart = performance.now();
        const clock = schedulers.length || manifest.transportInputChannels ? clockBlock(anchor, first, count, rate) : null;
        const phase = manifest.transportInputNames.map(name => clock[name === 'orbit_beat' ? 0 : 1]);
        const actions = schedulers.map(scheduler => {
            const buffer = new Float32Array(count);
            scheduler.render(buffer, clock);
            return buffer;
        });
        schedulingMs += performance.now() - scheduleStart;
        const dspStart = performance.now();
        const channels = processor.render([...phase, ...actions], count);
        dspRenderMs += performance.now() - dspStart;
        const copyStart = performance.now();
        if (!Array.isArray(channels) || channels.length !== captured.length ||
            channels.some(channel => channel.length !== count || !channel.every(Number.isFinite)))
            throw new Error('Unexpected or non-finite native DSP output.');
        for (let channel = 0; channel < captured.length; channel++)
            captured[channel].set(channels[channel].subarray(0, Math.min(count, frames - first)), first);
        validationAndCopyMs += performance.now() - copyStart;
    }
    const renderMs = performance.now() - renderStart;
    return { samples: captured[0], tapSamples: captured[1] ?? null, report: {
        schemaVersion: 2, patchId: manifest.patchId, patchSha256: manifest.patchSha256,
        sourceSha256: manifest.sourceSha256, nativeRevision: manifest.nativeRevision ?? null,
        nativeAssemblyVersion: manifest.nativeAssemblyVersion ?? null,
        faustVersion: runtime.version, sampleRateHz: rate, requestedSeconds: seconds,
        frames, processedFrames, paddingFrames: processedFrames - frames, chunkFrames,
        outputChannels: manifest.outputChannels, outputPlacement: manifest.outputPlacement, sampleFormat: 'float32le',
        transportInputNames: manifest.transportInputNames, tap: manifest.tap,
        beatsPerMinute: manifest.beatsPerMinute, stateOrigin: 'freshTransportZero',
        optimizedAwayControls,
        compileMs, instanceCreationMs, controlBindingMs, schedulingMs, dspRenderMs, validationAndCopyMs,
        renderIncludingSchedulingAndCopyMs: renderMs, finite: true
    } };
}

export function sampleBytes(samples) {
    const bytes = Buffer.alloc(samples.length * 4);
    for (let i = 0; i < samples.length; i++) bytes.writeFloatLE(samples[i], i * 4);
    return bytes;
}

async function main() {
    const [manifestPath, outputDirectory, rate = '48000', seconds = '2', ...extra] = process.argv.slice(2);
    if (!manifestPath || !outputDirectory || extra.length)
        throw new Error('Usage: node scripts/native-patch-render.mjs <manifest.json> <new-output-dir> [rate] [seconds]');
    const manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
    validateManifest(manifest);
    const start = performance.now();
    const runtime = await loadNativeRuntime(process.env.ORBIT_FAUST_DIR);
    const runtimeInitializationMs = performance.now() - start;
    const { samples, tapSamples, report } = await renderMaster(manifest, runtime, { rate: Number(rate), seconds: Number(seconds) });
    const encodingStart = performance.now();
    const bytes = sampleBytes(samples);
    report.sampleSha256 = hash(bytes);
    report.sampleBytes = bytes.length;
    const tapBytes = tapSamples ? sampleBytes(tapSamples) : null;
    report.tapSampleSha256 = tapBytes ? hash(tapBytes) : null;
    report.tapSampleBytes = tapBytes?.length ?? 0;
    report.runtimeInitializationMs = runtimeInitializationMs;
    report.encodingAndHashMs = performance.now() - encodingStart;
    report.wallThroughEncodingMs = performance.now() - start;
    report.nativeExportMetrics = manifest.nativeExportMetrics ?? null;
    const writeStart = performance.now();
    await mkdir(outputDirectory);
    await writeFile(join(outputDirectory, 'master.f32'), bytes, { flag: 'wx' });
    if (tapBytes) await writeFile(join(outputDirectory, 'tap.f32'), tapBytes, { flag: 'wx' });
    report.sampleFileWriteMs = performance.now() - writeStart;
    report.nodePeakRssThroughSampleWriteKiB = process.resourceUsage().maxRSS;
    await writeFile(join(outputDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href)
    main().catch(error => { console.error(error.message); process.exitCode = 1; });
