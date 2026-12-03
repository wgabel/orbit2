# DSP baseline contract

Run `python3 orbit3/benchmarks/faust/compare.py` from the repository root with Rust stable, Python 3, Faust (including architecture headers) and a C++17 compiler installed on Linux. See [Faust architecture documentation](https://faustdoc.grame.fr/manual/architectures/).

Two identical musical workloads: 1 and 32 independent sine/gain chains, summed mono, frequencies 220 + 17*i Hz and per-voice gain 0.5/voices. Sample rate 48 kHz, block 128 samples, 256 warmup blocks, 10,000 measured blocks. Rust uses the prepared modular engine; Faust generates a fused C++ graph compiled at -O3. Output statistics and signal sanity checks run outside measured compute. Record compiler versions, mean, p95, p99, max, deadline overruns, peak and RMS in JSON. No device callbacks are involved.

The RMS tolerance is 3%; peak must remain at or below 0.501. Different oscillator algorithms and phase conventions mean sample-identical output is not expected. This compares two real execution strategies, not language performance in isolation. Faust can optimize fixed parameters and fuse nodes; Rust retains independent runtime controls. No architecture decision follows from this workload alone. Dynamic parameters, comparable oscillator algorithms, additional effects, embedded Faust kernels and physical device testing are subsequent work.

The separate workflow only runs for benchmark-specific PR changes (or manual dispatch if available). Ordinary feature PRs do not install Faust or execute the comparison. GitHub-hosted timing is diagnostic, not a hard real-time guarantee. Manual workflow dispatch can require the workflow to exist on the default branch; do not modify main merely to enable it.

## First verified baseline (PR #274)

[CI run 47189033158](https://github.com/wgabel/orbit2/actions/runs/47189033158), Rust 1.100.0, Faust 2.81.10, GCC 15.2.0. All cases passed signal checks and recorded zero deadline misses.

| Voices | Rust modular mean (µs) | Faust fused C++ mean (µs) | Ratio |
|---|---:|---:|---:|
| 1 | 1.340 | 0.347 | 3.86x |
| 32 | 42.989 | 7.690 | 5.59x |

## Reusable Faust-generated Rust voice

The third variant generates one sine/gain kernel using Faust's Rust backend at build time. The Rust host instantiates independent voices and supplies frequency and gain via preallocated audio-rate input buffers. No compiler is involved in rendering. This tests the hybrid integration route, not yet Orbit core integration. It uses Faust's oscillator but retains separate voice execution and mixing. Constants in the fused C++ case can still be optimized more aggressively. Normal CI does not compile generated source. Preserve Faust's physical-model library as a candidate source of precompiled instrument kernels; verify an actual physical instrument separately before committing to this backend. See [Faust compiler options](https://faustdoc.grame.fr/manual/options/).


## Verified hybrid result (PR #275)

[CI run 47190273020](https://github.com/wgabel/orbit2/actions/runs/47190273020). All signal checks passed, with zero measured deadline misses.

| Voices | Rust modular mean (µs) | Faust-generated Rust mean (µs) | Faust fused C++ mean (µs) |
|---|---:|---:|---:|
| 1 | 1.285 | 0.589 | 0.347 |
| 32 | 42.759 | 17.812 | 7.683 |

The generated Rust voice is 2.40x faster than this modular baseline at 32 voices, while the fused graph remains faster. This supports investigating hybrid kernels; it does not establish performance of physical instruments or prove the final architecture.

## Experimental physical instrument

The opt-in `faust-instruments` feature compiles Faust's `pm.marimbaBarModel` into Rust during Cargo build. It exposes a normal graph node, `marimba`, with frequency (100–1000 Hz), gate (0–1, rising threshold 0.5), and mono audio output. Strike position is fixed. The model represents the resonating bar, not the complete marimba body or tube. An impulse excites the bar on the next nonempty render block; holding the gate does not sustain excitation. Multiple strikes within a block boundary coalesce. Model state belongs to the audio engine. Frequency and gate changes do not regenerate code or reset state. Prototype supports 44.1/48 kHz. Only the optional build requires Faust; execution does not invoke a compiler.

Build and test: `cd orbit3 && cargo test -p orbit-core --features faust-instruments`. For the CLI: `cargo run -p orbit-cli --features orbit-core/faust-instruments -- nodes`. Without the feature the catalog does not expose this node. Dedicated CI verifies affected core changes. The test checks finite output, nonzero strike response, decay while holding the gate, retriggering, and zero heap operations in the tested render loop. Subjective timbre, dynamic pitch accuracy, sample-accurate event delivery, platform builds and performance remain to be verified.
