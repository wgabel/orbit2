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
