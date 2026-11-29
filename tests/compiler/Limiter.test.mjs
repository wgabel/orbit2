import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const fixture = JSON.parse(await readFile(join(process.env.ORBIT_GRAPH_PROBE_DIR, 'limiter.json'), 'utf8'));
const faust = process.env.ORBIT_FAUST_DIR;
const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator } =
    await import(pathToFileURL(join(faust, 'dist/esm/index.js')));
const compiler = new FaustCompiler(new LibFaust(await instantiateFaustModuleFromFile(join(faust, 'libfaust-wasm/libfaust-wasm.js'))));
const factory = await compiler.createMonoDSPFactory('LimiterGraph', fixture.source, '');

async function create(rate, overrides = {}) {
    const dsp = await new FaustMonoDspGenerator().createOfflineProcessor(rate, 128, { ...factory, soundfiles: {} });
    function apply(values) {
        for (const [name, value] of Object.entries(values)) {
            const path = dsp.getParams().find(p => p.endsWith('/' + name));
            assert.ok(path, 'Missing control ' + name);
            dsp.setParamValue(path, value);
        }
    }
    apply({ ...fixture.values, ...overrides });
    function render(seconds) {
        const [samples] = dsp.render([], Math.ceil(rate * seconds / 128) * 128);
        assert.ok(samples.every(Number.isFinite));
        return samples;
    }
    return { apply, render };
}
const peak = samples => samples.reduce((max, v) => Math.max(max, Math.abs(v)), 0);
const bound = db => 10 ** (db / 20);
for (const rate of [44100, 48000]) {
    test(`Limiter passes quiet audio unchanged, bounds overloaded samples and preserves bypass at ${rate} Hz`, async () => {
        const quiet = (await create(rate)).render(.25);
        const dryQuiet = (await create(rate, { [fixture.bypass]: 1 })).render(.25);
        assert.ok(peak(quiet) > .1);
        assert.ok(quiet.every((v, i) => Math.abs(v - dryQuiet[i]) < .00001));
        const loud = await create(rate, { [fixture.amplitude]: 1 });
        const wet = loud.render(.25);
        assert.ok(peak(wet) <= bound(-1) + .00001 && peak(wet) > .8);
        const dry = (await create(rate, { [fixture.amplitude]: 1, [fixture.bypass]: 1 })).render(.25);
        assert.ok(peak(dry) > 2);
        loud.apply({ [fixture.ceiling]: -12 });
        assert.ok(peak(loud.render(.25)) <= bound(-12) + .00001);
        const silence = (await create(rate, { [fixture.amplitude]: 0 })).render(.25);
        assert.ok(peak(silence) < .00001);
    });
    test(`Limiter gain recovers at its configured release rate at ${rate} Hz`, async () => {
        const fast = await create(rate, { [fixture.amplitude]: 1, [fixture.release]: 20 });
        const slow = await create(rate, { [fixture.amplitude]: 1, [fixture.release]: 400 });
        fast.render(.5);
        slow.render(.5);
        fast.apply({ [fixture.amplitude]: .05 });
        slow.apply({ [fixture.amplitude]: .05 });
        const a = fast.render(.3), b = slow.render(.3);
        assert.ok(peak(a.slice(-Math.floor(rate * .05))) > peak(b.slice(-Math.floor(rate * .05))) + .02);
        const recovered = slow.render(3);
        assert.ok(Math.abs(peak(recovered.slice(-Math.floor(rate * .1))) - .2) < .002);
    });
}
