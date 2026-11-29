import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const fixture = JSON.parse(await readFile(join(process.env.ORBIT_GRAPH_PROBE_DIR, "multiband-eq.json"), "utf8"));
const faust = process.env.ORBIT_FAUST_DIR;
const { instantiateFaustModuleFromFile, LibFaust, FaustCompiler, FaustMonoDspGenerator } =
    await import(pathToFileURL(join(faust, "dist/esm/index.js")));
const compiler = new FaustCompiler(new LibFaust(await instantiateFaustModuleFromFile(join(faust, "libfaust-wasm/libfaust-wasm.js"))));
const factory = await compiler.createMonoDSPFactory("MultibandEqGraph", fixture.source, "");

async function createProcessor(rate) {
    const dsp = await new FaustMonoDspGenerator().createOfflineProcessor(rate, 128, { ...factory, soundfiles: {} });
    const paths = dsp.getParams();
    const apply = values => {
        for (const [name, value] of Object.entries(values)) {
            const path = paths.find(p => p.endsWith("/" + name));
            assert.ok(path, "Missing control " + name);
            dsp.setParamValue(path, value);
        }
    };
    apply(fixture.values);
    return { dsp, apply };
}

function amplitude(samples, rate, tone) {
    let real = 0, imaginary = 0;
    // Analyze a whole second after settling (all test tones are integer Hz).
    for (let i = 0; i < rate; i++) {
        const sample = samples[samples.length - rate + i];
        const angle = 2 * Math.PI * tone * i / rate;
        real += sample * Math.cos(angle);
        imaginary += sample * Math.sin(angle);
    }
    return 2 * Math.hypot(real, imaginary) / rate;
}

function render(dsp, rate, seconds = 2) {
    const [samples] = dsp.render([], Math.ceil(rate * seconds / 128) * 128);
    assert.ok(samples.every(Number.isFinite), "Nonfinite EQ output");
    return samples;
}
const enabled = value => Object.fromEntries(fixture.enables.map(name => [name, value]));

for (const rate of [44100, 48000]) {
    test(`Eight-slot EQ compiled response agrees with the configured curve at ${rate} Hz`, async () => {
        const { dsp, apply } = await createProcessor(rate);
        const baselines = new Map();
        apply(enabled(0));
        for (const tone of fixture.tones) {
            apply({ [fixture.carrier]: tone });
            const dry = amplitude(render(dsp, rate), rate, tone);
            assert.ok(dry > .01 && dry < .02, `Unexpected dry carrier: ${dry}`);
            baselines.set(tone, dry);
        }
        let worstError = 0;
        for (const scenario of fixture.cases) {
            apply(scenario.overrides);
            const expected = scenario.predictions.find(value => value.rate === rate).magnitudes;
            for (const [index, tone] of fixture.tones.entries()) {
                apply({ [fixture.carrier]: tone });
                const actual = amplitude(render(dsp, rate), rate, tone) / baselines.get(tone);
                worstError = Math.max(worstError, Math.abs(actual - expected[index]));
                // 1.2% relative tolerance above the float/settling floor.
                // Nulls (notch center) need an absolute magnitude tolerance.
                assert.ok(Math.abs(actual - expected[index]) <= Math.max(.0005, expected[index] * .012),
                    `${scenario.name}, ${tone} Hz: measured ${actual}, expected ${expected[index]}`);
            }
        }
        console.log(`Multiband EQ ${rate} Hz: ${fixture.cases.length * fixture.tones.length} comparisons, max linear error ${worstError}`);
    });

    test(`Eight enabled EQ stages accept live base edits and return to unity when disabled at ${rate} Hz`, async () => {
        const { dsp, apply } = await createProcessor(rate);
        apply({ ...enabled(0), [fixture.carrier]: 440 });
        const dry = amplitude(render(dsp, rate), rate, 440);
        // Verify a live gain change in the same factory has a measurable response.
        apply({ ...fixture.cases.find(value => value.name === "Bell-1").overrides, [fixture.carrier]: 1000 });
        const boosted = amplitude(render(dsp, rate), rate, 1000);
        apply({ [fixture.firstGain]: -6 });
        const cut = amplitude(render(dsp, rate), rate, 1000);
        assert.ok(boosted / cut > 3.8 && boosted / cut < 4.2, "Live gain must change the actual filter response");
        apply({ ...fixture.cases.find(value => value.name === "all-eight").overrides, [fixture.carrier]: 440 });
        render(dsp, rate, .25);
        apply(fixture.liveEdits);
        const wet = render(dsp, rate);
        assert.ok(wet.every(value => Math.abs(value) < .9), "Unexpectedly large edited response");
        assert.ok(wet.some(value => Math.abs(value) > .001), "All stages unexpectedly silent");
        // Disable the whole cascade after changing live parameter values.
        apply(enabled(0));
        const disabled = render(dsp, rate);
        assert.ok(Math.abs(amplitude(disabled, rate, 440) / dry - 1) < .005);
        // Re-enable without creating a new processor, then settle back to dry.
        apply(enabled(1));
        render(dsp, rate, .25);
        apply(enabled(0));
        const restored = render(dsp, rate);
        assert.ok(Math.abs(amplitude(restored, rate, 440) / dry - 1) < .005);
    });
}
