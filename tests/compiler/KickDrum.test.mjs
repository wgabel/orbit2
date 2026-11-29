import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { PitchPatternScheduler } from '../../src/Orbit.Infrastructure/wwwroot/audio/Components/PitchPatternScheduler.js';

const directory = process.env.ORBIT_GRAPH_PROBE_DIR;
const fixture = JSON.parse(await readFile(join(directory, 'kick-drum.json'), 'utf8'));
const faust = process.env.ORBIT_FAUST_DIR;
const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator } =
    await import(pathToFileURL(join(faust, 'dist/esm/index.js')));
const compiler = new FaustCompiler(new LibFaust(await instantiateFaustModuleFromFile(join(faust, 'libfaust-wasm/libfaust-wasm.js'))));
const factory = await compiler.createMonoDSPFactory('KickDrumCandidate', fixture.source, '');
assert.ok(factory, 'Native kick must compile');

const rms = samples => Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length);
function peak(samples) {
    let result = 0;
    for (const value of samples) {
        assert.ok(Number.isFinite(value), 'Non-finite kick sample');
        result = Math.max(result, Math.abs(value));
    }
    return result;
}
function magnitude(samples, rate, frequency) {
    let re = 0, im = 0;
    for (let i = 0; i < samples.length; i++) {
        const window = .5 - .5 * Math.cos(2 * Math.PI * i / (samples.length - 1));
        const phase = 2 * Math.PI * frequency * i / rate;
        re += window * samples[i] * Math.cos(phase);
        im += window * samples[i] * Math.sin(phase);
    }
    return Math.hypot(re, im) / samples.length;
}

// Listening artifact is the native master samples, without normalizing or changing the sound.
function wav(samples, rate) {
    const bytes = Buffer.alloc(44 + samples.length * 2);
    bytes.write('RIFF', 0); bytes.writeUInt32LE(bytes.length - 8, 4);
    bytes.write('WAVEfmt ', 8); bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22);
    bytes.writeUInt32LE(rate, 24); bytes.writeUInt32LE(rate * 2, 28);
    bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34);
    bytes.write('data', 36); bytes.writeUInt32LE(samples.length * 2, 40);
    for (let i = 0; i < samples.length; i++)
        bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), 44 + i * 2);
    return bytes;
}

for (const rate of [44100, 48000]) {
    test('Native Kick Drum: attack, tail, controls and repeat strikes at ' + rate + ' Hz', async () => {
        const length = Math.ceil(2.5 * rate / 128) * 128;
        const window = (audio, start, end) => audio.subarray(Math.round(rate * start), Math.round(rate * end));
        const results = new Map();
        const report = {};
        for (const settings of fixture.cases) {
            const dsp = await new FaustMonoDspGenerator().createOfflineProcessor(rate, 128, { ...factory, soundfiles: {} });
            for (const [name, value] of Object.entries(settings.values)) {
                const path = dsp.getParams().find(p => p.endsWith('/' + name));
                assert.ok(path, 'Missing control ' + name);
                dsp.setParamValue(path, value);
            }
            const input = Array.from({ length: fixture.phaseChannels + fixture.actionCount }, () => new Float32Array(length));
            for (const time of [.5, 1.5])
                input[fixture.phaseChannels + fixture.actionIndex][Math.round(time * rate)] = 1;
            const [audio] = dsp.render(input, length);
            const max = peak(audio);
            let peakTime = 0;
            for (let i = 0; i < audio.length; i++) if (Math.abs(audio[i]) === max) { peakTime = i / rate; break; }
            const first = rms(window(audio, .5, .6));
            const second = rms(window(audio, 1.5, 1.6));
            const tail = rms(window(audio, .62, .75));
            const silence = window(audio, 1.1, 1.4);
            const residualRms = rms(silence);
            const residualPeak = peak(silence);
            report[settings.name] = { peak: max, peakTime, firstRms: first, secondRms: second, tailRms: tail, residualRms, residualPeak };
            console.log('Kick Drum case ' + rate + ' ' + settings.name + ': ' + JSON.stringify(report[settings.name]));
            results.set(settings.name, audio);
            assert.ok(peak(window(audio, 0, .5)) < 1e-6, 'Sound before trigger: ' + settings.name);
            assert.ok(max < .98, 'Insufficient peak headroom: ' + settings.name + ' ' + max + ' at ' + peakTime + 's');
            assert.ok(residualRms < 1e-5 && residualPeak < 1e-5, 'Tail did not return to silence: ' + settings.name + ' RMS=' + residualRms + ' peak=' + residualPeak);
            if (settings.name === 'silent') {
                assert.ok(max < 1e-6, 'Power zero must be silent');
            } else {
                assert.ok(first > .001 && second > .001, 'Missing hit: ' + settings.name);
            }
        }
        assert.ok(report.hard.firstRms > report.soft.firstRms * 2, 'Power did not change hit energy');
        assert.ok(report.ringing.tailRms > Math.max(1e-5, report.tight.tailRms * 4), 'Damping did not shorten the tail');

        // Size affects the low fundamental itself, not just the transient brightness.
        for (const [name, expected, other] of [['small', 85, 38], ['large', 38, 85]]) {
            const body = window(results.get(name), .60, .70);
            const expectedMagnitude = magnitude(body, rate, expected);
            const otherMagnitude = magnitude(body, rate, other);
            report[name].expectedFundamentalMagnitude = expectedMagnitude;
            report[name].oppositeFundamentalMagnitude = otherMagnitude;
            assert.ok(expectedMagnitude > otherMagnitude * 1.5, 'Size did not shift low fundamental: ' + name);
            const roomFrequency = name === 'small' ? 200 : 100;
            const otherRoom = name === 'small' ? 100 : 200;
            report[name].roomFundamentalMagnitude = magnitude(body, rate, roomFrequency);
            report[name].oppositeRoomFundamentalMagnitude = magnitude(body, rate, otherRoom);
        }
        console.log('KICK DRUM ' + rate + ' ' + JSON.stringify(report));
        await writeFile(join(directory, 'kick-drum-report-' + rate + '.json'), JSON.stringify(report, null, 2));
        for (const name of ['default', 'soft', 'hard', 'small', 'large', 'ringing', 'tight'])
            await writeFile(join(directory, 'kick-drum-' + name + '-' + rate + '.wav'), wav(results.get(name), rate));
    });
}

const velocityFixture = JSON.parse(await readFile(join(directory, 'kick-drum-velocity.json'), 'utf8'));
const velocityFactory = await compiler.createMonoDSPFactory('KickDrumVelocity', velocityFixture.source, '');
assert.ok(velocityFactory);
for (const rate of [44100, 48000]) {
    test('Kick Drum retains sequencer strike velocity after short gates at ' + rate, async () => {
        const length = Math.ceil(2.5 * rate / 128) * 128;
        async function render(gateFraction) {
            const dsp = await new FaustMonoDspGenerator().createOfflineProcessor(rate, 128, { ...velocityFactory, soundfiles: {} });
            for (const [name, value] of Object.entries(velocityFixture.values)) {
                const path = dsp.getParams().find(p => p.endsWith('/' + name));
                assert.ok(path, name); dsp.setParamValue(path, value);
            }
            const clock = Array.from({length:7}, () => new Float32Array(length));
            for (let i=0;i<length;i++) { clock[4][i]=Math.floor(i/rate); clock[5][i]=(i/rate)%1; }
            const scheduler = new PitchPatternScheduler({loop:true,free:true,count:5,ticks:4,seconds:.5,notes:true,gateFraction,
                steps:[129,70,129,70,129,...Array(59).fill(0)],velocityOverrides:[-1,.8,-1,0,-1,...Array(59).fill(-1)]});
            const action = new Float32Array(length);
            scheduler.render(action,clock);
            return dsp.render([action], length)[0];
        }
        const short = await render(.05), long = await render(.8);
        const first = short.subarray(Math.round(.55*rate), Math.round(.67*rate));
        assert.ok(rms(first) > .005, 'Short gate cut off the natural decay');
        assert.ok(peak(short.subarray(Math.round(1.5*rate), Math.round(2*rate))) < 1e-6, 'Zero velocity emitted a strike');
        let difference = 0;
        for (let i=0;i<short.length;i++) difference = Math.max(difference, Math.abs(short[i]-long[i]));
        assert.ok(difference < 1e-6, 'Gate duration changed one-shot audio: ' + difference);
        console.log('Kick Drum velocity ' + rate + ': tail RMS ' + rms(first) + ', short/long gate max delta ' + difference);
    });
}
