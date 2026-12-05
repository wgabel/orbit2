# Native audio stress tests

The DSP-only benchmark measures calculation time but cannot tell us whether the operating system delivers continuous sound. The native tests run the same prepared Orbit engine from real device callbacks.

## Windows WASAPI

The standalone Windows executable uses CPAL 0.15.3's WASAPI shared-mode backend, not a browser or separate synthesizer. It requests the default device configuration (or a user-selected fixed buffer size). It generates 1–512 independent sine/gain/output chains with a combined peak bounded by 0.05 full scale; start with low speaker volume. The audio callback renders into preallocated 128-frame mono scratch storage and copies samples to each device channel. Longer and non-multiple callback sizes are processed in chunks without resetting the engine. A bounded atomic histogram and counters record timing; no logging, heap allocation or graph preparation occurs in the application's callback. CPAL owns its callback thread; the engine is destroyed during joined stream teardown, not during rendering.

Build on Windows with Rust stable:
```powershell
cd orbit3/native/windows-stress
cargo build --release
.\target\release\orbit-windows-stress.exe --voices 32 --seconds 10
.\target\release\orbit-windows-stress.exe --voices 128 --seconds 60 --buffer-frames 128
```

Try default buffering first, then fixed buffer sizes only if accepted by the device. Redirect stdout to a JSON file if needed. CI builds and publishes the executable and runs device-independent unit tests; do not treat runner compilation as hardware playback verification.

The report includes actual callback frame counts, average/max calculation and channel-copy time, p95/p99 upper bounds from 10-microsecond buckets (overflow uses maximum), processing budget misses, render errors and CPAL stream errors. Callback-to-playback estimates are device-clock predictions, not measured acoustic latency. A processing budget miss is not proof of a hardware underrun; CPAL does not expose a reliable hardware underrun count here, so that field is null. A successful process exit does not guarantee glitch-free playback. Record physical machine, audio device, buffer setting, workload and observed glitches alongside JSON. Bluetooth and wired output should be measured separately.

This is a diagnostic program, not production playback or a replacement for the CLI command system. Native device testing, exclusive mode, explicit hardware underrun instrumentation, device-loss recovery and Android Oboe remain outstanding. No performance threshold is asserted by hosted Windows CI.


## Android Oboe

A standalone, installable arm64-v8a test APK (Android 8 or later) uses Java only for three input fields, start/stop and a copyable JSON report; this is not the final Kotlin application. Oboe 1.9.3 requests a mono float low-latency output stream, preferring exclusive mode and retrying shared mode when open fails. The actual API, mode, rate, burst and buffer are reported. The C++ callback supplies the OS buffer to a small Rust C ABI bridge. Both Windows and Android construct the same sine/gain chains through the shared stress-common crate. The Rust bridge allocates on preparation and releases its engine after the stream closes, never inside render. No Faust compiler is needed for this sine workload.

The report includes callback counts, timing distribution, processing budget misses, render/stream errors and the difference between Oboe's initial and final xrun counts when both are supported (otherwise null). This is an audio-stream counter, not an acoustic glitch detector. The C++ worker owns stream stop/close; callback errors are signalled atomically. Stop or leaving the foreground requests cancellation. Use low speaker volume, select 32 voices/10 seconds/default buffer first, then 128 voices/60 seconds and test smaller buffers. Record actual sample rate, API, sharing mode, hardware, wired/Bluetooth and audible glitches with the JSON. A 30-minute test remains a physical-device checkpoint. The APK requests no recording or network permissions.

Build on Linux with JDK 17, Gradle 8.9, Android SDK 35, NDK 27.2.12479018, CMake 3.22.1 and Rust stable:
```sh
cd orbit3/native/android-stress
rustup target add aarch64-linux-android
export CARGO_TARGET_AARCH64_LINUX_ANDROID_LINKER="$ANDROID_HOME/ndk/27.2.12479018/toolchains/llvm/prebuilt/linux-x86_64/bin/aarch64-linux-android26-clang"
cargo build --manifest-path rust/Cargo.toml --release --target aarch64-linux-android
gradle :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

CI builds the APK and tests the Rust bridge without a device. No actual playback, latency or xrun measurements are implied by a successful build. Native device testing is O3-07c.


## Android physical-device report and audibility follow-up

First owner report, 2026-12-03: 32 voices, AAudio shared low-latency, 48 kHz, 256-frame bursts and 512-frame buffer. Cancelled after 3.14757 seconds; 580 callbacks, 148480 frames, mean processing 519659 ns, p95 upper 660000 ns, p99 upper 710000 ns, max 765846 ns, zero budget misses, render/stream errors and reported xruns. The owner heard no sound. Do not mark audible playback or long-duration verification complete.

The original 32-voice workload has a theoretical long-term RMS of 0.00625 (-44.08 dBFS), with frequencies 220–251 Hz. Low signal level and speaker response are hypotheses, not confirmed causes. The revised app provides a five-second 880 Hz reference tone at 0.15 peak, using the same Rust engine, and a selectable 4x stress volume boost (0.20 combined theoretical peak, enabled by default). Turn boost off to preserve the original Windows-comparable signal. Start at low media volume. The app explicitly requests media/music usage and maps volume buttons to media volume. Reports include test mode, output device ID, peak, RMS, nonzero and nonfinite sample counts measured at the submitted mono output buffer. Silent or invalid output fails the diagnostic. Signal analysis is included in callback timing, so comparisons against earlier timing results must account for instrumentation. Nonzero samples still do not establish acoustic playback. Run the reference tone first, then original and boosted stress tests; check media volume and output routing if none is audible.

## Audible stress waveform

The owner confirmed audible reference playback (880 Hz, measured peak 0.15, RMS 0.106065, 929 callbacks, 237824 samples, 48 kHz, mean 87277 ns, p99 upper 170000 ns, max 269231 ns, zero budget misses, invalid samples and reported xruns). However the boosted stress workload remained inaudible. The specific cause is not confirmed without the corresponding stress report.

The default Android stress mode now uses N independent oscillator/gain/output chains, all at the same 880 Hz frequency and initial phase, each with gain 0.15/N. The combined output should match the audible reference tone (peak 0.15, RMS approximately 0.106) at every workload, apart from floating-point summation differences. No extra reference tone masks the stress signal: all output comes from the actual workload. Tests verify 3N prepared kernels and sample agreement at 1, 32, 128, 256 and 512 voices. The original varying-frequency Windows-comparable workload remains available by unchecking Audible stress tone. Reports identify the new mode as audible_stress_880hz. It tests independent kernel execution, not musical complexity or different-frequency workload behavior; physical stress audibility remains to be verified.


## Physical Android baseline: audible stress playback (2026-12-03)

APK v0.2 (PR #281). Owner confirms the stress tone is audible. All five runs reported AAudio, shared mode, low latency, output device ID 3, 48000 Hz mono float, 256-frame bursts and callback sizes, capacity 2048 frames, actual buffer 512 frames, default requested buffer, requested duration 10 seconds, signal peak 0.15, zero nonfinite samples, zero render/stream errors and successful stop/close. Test mode audible_stress_880hz; nonzero samples equal frames minus one. Device model, OS build, thermal state, power mode and per-run audible glitch observations not reported. Timing includes sample diagnostics.

| Voices | Elapsed s | Cancelled | Callbacks | Frames | Mean ns | P95 upper ns | P99 upper ns | Max ns | Budget misses | Xruns | RMS |
|---:|---:|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 128 | 10.0002 | false | 1732 | 443392 | 4198950 | 9150000 | 9350000 | 9873770 | 484 | 131 | 0.106066 |
| 64 | 10.0109 | false | 1866 | 477696 | 4125810 | 4850000 | 5030000 | 5380846 | 1 | 0 | 0.106066 |
| 80 | 10.0183 | false | 1867 | 477952 | 4025810 | 5870000 | 6120000 | 8616538 | 556 | 1 | 0.106066 |
| 100 | 10.0061 | false | 1863 | 476928 | 3830340 | 7220000 | 7400000 | 9431077 | 514 | 1 | 0.106066 |
| 128 | 4.71919 | true | 822 | 210432 | 4220080 | 9150000 | 9400000 | 9844231 | 230 | 51 | 0.106067 |

Nominal callback budget: 5.333333 ms. At 64 voices there was one processing-budget miss and no reported xruns in ten seconds, not proof of sustained glitch-free playback. At 80 and 100 voices many callbacks exceed budget; one reported xrun each. At 128 voices two runs show reproducible severe timing overruns and xruns. The first 128-voice run delivered 443392 generated frames in 10.0002 wall seconds (9.2373 seconds of generated audio), not a direct measurement of acoustic silence. A 512-frame buffer represents 10.667 ms of samples; buffering can absorb some late callbacks, but this is not measured end-to-end latency. The nonmonotonic means and increasing upper percentiles warrant investigation; CPU frequency scaling, scheduling and thermal effects are hypotheses, not established causes. Status ok indicates stream completion, not a performance pass.

Each oscillator currently evaluates double-precision sin and fractional phase wrap for every sample; 128 voices require 6.144 million sine evaluations per second at real-time speed, in addition to gain, output summation and per-kernel buffer traffic. Earlier hosted Faust comparisons show the value of testing a table-based oscillator, not a guarantee of Android speedup. Next isolate wall time versus thread CPU time and compare identical graphs using the existing oscillator and an independently selectable, precomputed interpolated sine table. Preserve independent oscillators and phase continuity; verify waveform accuracy, no allocations, and the same callback/buffer configuration. Record longer repeated runs after optimization; do not mark O3-07c complete yet.

## Android v0.3: controlled oscillator comparison

Use the same audible waveform, voice count, duration and buffer for both runs. Uncheck Use interpolated sine table for direct sine evaluation, check it for the experimental 4096-interval linearly interpolated table. Both use the same prepared graph and separate oscillator phase state; the table is shared read-only within the engine and built before playback. The experimental table also replaces fractional phase wrapping with conditional subtraction. Engine::prepare continues to select direct sine by default; no patch schema changes. The test app defaults to the table. Automated checks compare samples across frequencies, sample rates, block boundaries and parameter changes, verify no heap operations during rendering, and verify identical audible stress amplitude and independent kernel counts for both algorithms.

The report identifies sine_algorithm and separates mean/max render wall time from full callback wall time. CLOCK_THREAD_CPUTIME_ID measures CPU time spent executing on the callback thread; report sample count, mean, p95/p99 upper bounds, max and budget misses, or null when unavailable. The clamped wall-minus-CPU estimate includes measurement overhead and is not a direct scheduler trace. Timing includes existing signal analysis and additional clock instrumentation, so compare direct and table in the same version rather than assuming old timings are identical. Histogram overflow uses the observed maximum. Alternate 128 and 256 voice tests, 10 seconds initially, identical requested buffer (0), then longer repeated runs if stable. No promised speedup or sustained playback result before device measurements.


## Physical Android v0.3 comparison (2026-12-03)

Four owner-provided reports from PR #283 APK. Same AAudio shared low-latency output device ID 3, 48000 Hz mono, 256-frame bursts and callback sizes, 2048-frame capacity and 512-frame buffer; requested buffer 0 and duration 10 seconds. All completed without cancellation, nonfinite samples, render/stream errors or stop/close errors. Audible stress 880 Hz, peak 0.15; RMS 0.106066 except 256 table voices (0.106065). Per-run acoustic glitch observations, device temperature and CPU frequency are not supplied.

| Algorithm | Voices | Elapsed s | Callbacks | Frames | Nonzero samples | Wall mean ns | Wall p95 upper ns | Wall p99 upper ns | Wall max ns | Wall misses | Render mean ns | Render max ns | Xruns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 128 | 10.0169 | 1722 | 440832 | 440831 | 4392260 | 9200000 | 9400000 | 10047615 | 557 | 4372270 | 9831077 | 143 |
| Table | 128 | 10.0095 | 1863 | 476928 | 475338 | 3169930 | 3610000 | 4000000 | 5394539 | 1 | 3127550 | 5353308 | 0 |
| Table | 256 | 10.0198 | 1868 | 478208 | 476613 | 3841370 | 6800000 | 7080000 | 8129000 | 532 | 3816450 | 8073231 | 0 |
| Table | 300 | 10.0126 | 1866 | 477696 | 476103 | 3745590 | 7910000 | 8180000 | 9105846 | 442 | 3724060 | 9055154 | 15 |

| Algorithm | Voices | CPU samples | CPU mean ns | CPU p95 upper ns | CPU p99 upper ns | CPU max ns | CPU misses | Off-CPU mean estimate ns | Off-CPU max estimate ns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Direct | 128 | 1722 | 4263900 | 8930000 | 9010000 | 9053461 | 544 | 128363 | 1290696 |
| Table | 128 | 1863 | 3032710 | 3340000 | 3550000 | 5308923 | 0 | 137212 | 831231 |
| Table | 256 | 1868 | 3712480 | 6570000 | 6610000 | 7932616 | 504 | 128884 | 1056540 |
| Table | 300 | 1866 | 3628250 | 7680000 | 7720000 | 7801925 | 415 | 117339 | 1303921 |

At 128 voices the table lowers mean wall duration by 27.8%, p99 wall by 57.4%, p99 CPU by 60.6%, and measured xruns from 143 to 0 in these individual runs. The comparison includes conditional phase wrapping, not solely table lookup. At 256 table voices zero reported xruns coexist with 532 wall misses (28.5% of callbacks); at 300 table voices 442 wall misses (23.7%) and 15 reported xruns. Lower average duration at higher voice counts does not imply less computation. CPU frequency scaling and workload scheduling remain hypotheses. CPU budget misses track most wall misses, and mean estimated off-CPU duration is 0.117–0.137 ms; computational cost is the stronger immediate bottleneck. A 10-second test does not establish a sustained capacity or a precise threshold. The 256-voice short-run xrun target was observed once, but headroom remains insufficient. No 512-voice result yet. Next compare reusable-buffer planning and oscillator/gain/output loop fusion independently with the same graph and parameter semantics; retain unfused baseline and avoid combining identical oscillators as a test shortcut. Verify 128/256 voices with longer repeated runs after optimization.

## Android v0.4: controlled loop fusion

Enable the sine table and use the same audible 880 Hz workload, buffer and duration. Toggle Combine oscillator/gain/output loops to compare separate processing and fused chains. Preparation recognizes only contiguous oscillator → gain → output triples whose oscillator and gain each have exactly one reachable consumer. Fan-out, other topologies and physical instruments use the ordinary schedule. Original kernel identities, parameter targets, phase state, output summation order and independent oscillator calculations are retained. The fused loop calculates one sample, multiplies by gain and adds directly to the mono destination. It does not read or write intermediate sample buffers for that triple; buffers remain allocated in both modes to isolate the loop/traffic change. No graph changes, runtime compilation, identical-oscillator merging or buffer reuse allocator are introduced. Core default remains separate/direct. Android defaults to table/fused. Reports identify execution_mode and fused_chain_count; for the stress graph expect N fused chains or zero in separate mode. Tests check identical samples across parameter changes and block lengths, fan-out fallback, all four strategy combinations without allocations, and reference equivalence at multiple voice counts. Physical performance unverified until repeated same-device measurements. Compare 256 voices, 10 seconds, default buffer, with fusion off/on; then test 300/512 as headroom permits. Buffer lifetime reuse is a separate follow-up.


## Physical Android v0.4 loop fusion comparison (2026-12-03)

Four owner-provided reports using the successful Android build from PR #285 (run 47204369735). Identical audible_stress_880hz waveform, interpolated_table, AAudio shared low-latency, output device 3, 48000 Hz mono, 256-frame bursts and callback sizes, capacity 2048, actual buffer 512, requested buffer 0, requested duration 10 seconds. All runs completed without cancellation, nonfinite samples, render/stream errors or stop/close errors; peak 0.15 and RMS 0.106066. Per-run acoustic observations, temperature and CPU frequency not supplied.

| Execution | Voices | Fused chains | Elapsed s | Callbacks | Frames | Nonzero samples | Wall mean ns | Wall p95 upper ns | Wall p99 upper ns | Wall max ns | Wall misses | Render mean ns | Render max ns | Xruns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Separate | 300 | 0 | 10.017 | 1852 | 474112 | 472531 | 3835640 | 8020000 | 8190000 | 9028923 | 479 | 3813920 | 8985000 | 16 |
| Fused | 300 | 300 | 10.0087 | 1865 | 477440 | 475848 | 3817290 | 6360000 | 6640000 | 7957308 | 522 | 3792860 | 7887770 | 0 |
| Fused | 350 | 350 | 10.0019 | 1864 | 477184 | 475593 | 3854650 | 7340000 | 7560000 | 8053153 | 514 | 3833790 | 8004923 | 1 |
| Fused | 365 | 365 | 10.0041 | 1858 | 475648 | 474062 | 3945550 | 7640000 | 7860000 | 8304308 | 524 | 3924610 | 8258769 | 5 |

| Execution | Voices | CPU samples | CPU mean ns | CPU p95 upper ns | CPU p99 upper ns | CPU max ns | CPU misses | Off-CPU mean estimate ns | Off-CPU max estimate ns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Separate | 300 | 1852 | 3719540 | 7800000 | 7830000 | 7937074 | 452 | 116100 | 1742077 |
| Fused | 300 | 1865 | 3693360 | 6120000 | 6200000 | 7760384 | 490 | 123932 | 1317693 |
| Fused | 350 | 1864 | 3737950 | 7130000 | 7150000 | 7454384 | 490 | 116695 | 1194692 |
| Fused | 365 | 1858 | 3823480 | 7430000 | 7450000 | 7490078 | 497 | 122069 | 1336540 |

At 300 voices fusion reduced wall p99 18.9%, CPU p99 20.8%, and reported xruns 16 to 0; CPU mean decreased only 0.7%. Wall misses increased from 479 to 522 (28.0% of fused callbacks), so no sustained headroom claim. 350 and 365 voices report 1 and 5 xruns respectively. Highest tested zero-xrun workload progressed from 64 direct to 256 table to 300 table/fused, a 4.6875x ratio of observed short-run workload counts, not a measured sustained capacity or pure throughput multiplier. Buffering and CPU scaling may affect the results. Next measure buffer lifetime reuse on graphs that cannot be fused, while preserving the fused baseline. For the isolated stress graph, all intermediates already bypass memory during fused rendering; removing their allocations is a memory footprint improvement, not necessarily a meaningful callback speedup. Additional promising work is fixed-point phase accumulation and interpolation, compared against the existing table oscillator with equal graph and execution settings. Keep the 30-minute physical check open.

## Android v0.5: fixed-point phase comparison

The oscillator calculation selector offers direct sine, the previous floating-point interpolated table, and fixed-point table (default for this diagnostic only). All use independent oscillator state and the same graph, output levels, block sizes and optional fused chains. Fixed-point uses a 64-bit unsigned phase accumulator spanning one cycle; a rounded frequency-dependent increment is calculated during preparation or a parameter edit, and wrapping addition advances phase without a floating-point wrap branch. The top 12 bits address the existing 4096-interval sine table, the next 24 bits supply the interpolation fraction. The table and output samples remain float32; this is not integer audio. At 48 kHz one phase increment unit is about 2.6e-15 Hz (conversion also limited by input floating-point precision); frequency changes retain phase. No extra per-voice tables or audio-thread allocation. No default core behavior change. Tests cover frequency/phase changes, wrap boundary, allocation checks and equivalence in both execution modes. Compare floating table versus fixed-point table with fusion enabled and identical 300-voice, 10-second, default-buffer audible workload; then 256/350 as needed. Reports identify fixed_point_table. Measure before adopting it; no claimed improvement until device results. Buffer lifetime reuse and sustained testing remain open.


## Physical Android v0.5 fixed-point comparison (2026-12-03)

Six owner-provided reports from PR #287 APK (Android build 47206129339). All use fused_chains with fused chain count equal to voice count, audible_stress_880hz, AAudio shared low-latency, output device 3, 48000 Hz mono, 256-frame bursts and callback sizes, capacity 2048, actual buffer 512, requested buffer 0, requested duration 10 seconds. All completed without cancellation, nonfinite samples, render/stream errors or stop/close errors. Peak 0.15, RMS 0.106066 throughout. Per-run acoustic observations, temperature and CPU frequency not supplied.

| Algorithm | Voices | Elapsed s | Callbacks | Frames | Nonzero samples | Wall mean ns | Wall p95 upper ns | Wall p99 upper ns | Wall max ns | Wall misses | Render mean ns | Render max ns | Xruns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed | 300 | 10.012 | 1859 | 475904 | 475110 | 4316150 | 5110000 | 5290000 | 8942769 | 12 | 4278600 | 8867385 | 0 |
| Float | 300 | 10.007 | 1866 | 477696 | 476103 | 3898630 | 6340000 | 6600000 | 8235692 | 565 | 3874330 | 8166231 | 0 |
| Float | 350 | 10.0037 | 1864 | 477184 | 475593 | 3919490 | 7340000 | 7480000 | 7825923 | 529 | 3898770 | 7780615 | 1 |
| Fixed | 350 | 10.0169 | 1866 | 477696 | 476899 | 3961290 | 5780000 | 6010000 | 6718769 | 543 | 3932460 | 6666461 | 0 |
| Fixed | 500 | 10.0081 | 1830 | 468480 | 467699 | 4070470 | 8100000 | 8300000 | 8580384 | 551 | 4050700 | 8534231 | 33 |
| Float | 500 | 10.0074 | 1642 | 420352 | 418950 | 4798950 | 11069616 | 11069616 | 11069616 | 565 | 4780740 | 10988307 | 220 |

| Algorithm | Voices | CPU samples | CPU mean ns | CPU p95 upper ns | CPU p99 upper ns | CPU max ns | CPU misses | Off-CPU mean estimate ns | Off-CPU max estimate ns |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Fixed | 300 | 1859 | 4144490 | 4760000 | 4810000 | 7879232 | 2 | 171662 | 1063537 |
| Float | 300 | 1866 | 3770040 | 6120000 | 6140000 | 7530999 | 533 | 128585 | 1119154 |
| Float | 350 | 1864 | 3802120 | 7130000 | 7140000 | 7185002 | 504 | 117372 | 1114387 |
| Fixed | 350 | 1866 | 3819820 | 5530000 | 5560000 | 5608769 | 462 | 141477 | 1110000 |
| Fixed | 500 | 1830 | 3954310 | 7880000 | 7900000 | 7955080 | 537 | 116159 | 823619 |
| Float | 500 | 1642 | 4673880 | 10706234 | 10706234 | 10706234 | 559 | 125071 | 1200313 |

At 300 voices fixed point reduces reported wall p99 19.8% and CPU p99 21.7%, but CPU mean increases 9.9%; wall misses fall from 565/1866 to 12/1859 and CPU misses from 533 to 2. At 350 voices wall p99 falls 19.7%, CPU p99 22.1%, xruns from 1 to 0; wall misses remain 543/1866 (29.1%). At 500 voices xruns decrease 220 to 33 (85%), but neither algorithm is reliable. The floating-point 500-voice p95/p99 values hit histogram overflow and are reported as observed maxima, so percentage comparisons of those percentile upper bounds are not exact percentile speedups. The fixed-point path generated 9.76 seconds of samples during 10.0081 wall seconds at 500 voices, compared with 8.7573 seconds during 10.0074 wall seconds for float. Generated sample count is not measured acoustic duration. Over these short tests the highest observed zero-xrun workload rose from 64 direct to 350 fixed/fused (5.46875x ratio of tested counts, not a pure throughput multiplier). Nonmonotonic means and changing callback distributions remain consistent with possible CPU frequency scaling; do not infer a confirmed cause.

Fixed-point is a promising candidate for the production oscillator, but keep the core default unchanged until longer repeated tests and a more representative varying-frequency/mixed-node workload. The 300-voice fixed-point run is near the deadline at p99 (5.29 ms), not at the target of 50% budget. Validate at 128 and 256 voices for headroom, then a sustained run at a workload with adequate margin. Complete the planned buffer lifetime reuse on unfused graphs and compare memory use and callback time independently. Move toward representative instruments/effects/modulation rather than endlessly optimizing identical sine chains. The native 30-minute verification remains open.

## Scratch buffer lifetime reuse

The prepared engine now supports BufferMode::Dedicated (original one sample block per reachable kernel) and opt-in BufferMode::Reuse. Preparation counts readers of each nonfused intermediate, assigns an available slot to each producing step and releases its source only after the final reader. Destination assignment precedes source release; gain input and output cannot alias. A fused chain or output sink does not require scratch. This is safe Rust, with fixed indices and no allocation, lifetime analysis, locking or graph lookup in render. All original parameter targets and DSP state remain intact. Stateful instrument-owned storage and the sine table are excluded from scratch counts. Dedicated remains the default until measured.

Run `cargo run --release -p orbit-core --example buffer_reuse` from orbit3. The controlled benchmark alternates two engines using the same fixed-point oscillators, 128-sample blocks and 128/256 distinct-frequency oscillator → gain → gain → output chains that cannot fuse. After warmup, compare 2000 blocks per strategy, assert sample equality outside timing, report allocated scratch sample bytes and mean/p95/p99/max render time. The expected scratch count is 4N dedicated versus 2 reused; no claim that CPU time improves until measurements. Hosted timing is diagnostic, not native audio deadline verification. The benchmark runs in the existing CI only when its source changes or on manual verification. The Android app is unchanged in this slice. Later mixed workloads and device measurements should determine default adoption. Tests cover a shared signal across unrelated chains, fused bypass, parameter updates, and allocation-free render.

## Measured buffer lifetime reuse (PR #289)

Hosted release benchmark, CI run 47208605588: both strategies produced exactly equal samples throughout. At 128 independent four-node chains, scratch allocation dropped from 512 blocks (262144 bytes) to 2 blocks (1024 bytes); mean 38685.102 to 38304.1125 ns, p99 45509 to 45338 ns. At 256 chains, 1024 blocks (524288 bytes) dropped to 2 (1024 bytes); mean 77406.4645 to 76879.78 ns, p99 90946 to 89354 ns. This is a 99.8% reduction in scratch sample storage at 256 chains, not total engine memory; small timing differences on hosted infrastructure do not prove device speedup. All four verification workflows passed, including the retried Faust installation. Dedicated remains the core default pending representative workload comparison.

## Mixed DSP workload comparison

Run `cargo run --release -p orbit-core --features faust-instruments --example mixed_workload` from orbit3 with Faust installed. Compares current core defaults (direct sine, separate loops, dedicated scratch) against fixed-point table, fused eligible chains and reusable scratch. Uses distinct-frequency sine voices with periodically edited gains and physical Faust marimbas with staggered repeated strikes. Three workloads: 16/4, 64/16, 128/32 sine/marimba voices. Each voice has its own gain and output. All state, control targets and timing arrays are prepared before rendering; changes are applied at block boundaries. Alternate execution order, 256 warmup blocks, 3000 measured 128-frame blocks at 48 kHz. Timing includes periodic control updates and DSP, excludes output analysis. Validate finite output, nonzero mixed energy, expected fusion/scratch counts and maximum sample difference below 1e-5. Report mean/p95/p99/max, nominal budget misses, peak/RMS and buffer counts. This is an intentionally bounded mixed-kernel diagnostic, not a finished musical patch, filter/reverb/modulation engine, physical-device measurement or guarantee of realtime performance. No default changes. Existing Faust CI runs this release benchmark when its source or workflow changes; no new workflow. Results pending.

## Mixed workload results and engine defaults

PR #290 verified successfully. Two paired hosted release runs (47211514853 and 47212707826) compared original and optimized engines. All waveforms agreed within 5.22e-8 maximum absolute sample error. Scratch buffers decreased from 60/240/480 to two for the respective workloads.

| Run | Sines / marimbas | Original mean ns | Optimized mean ns | Original p99 ns | Optimized p99 ns | Original / optimized budget misses |
|---|---|---:|---:|---:|---:|---:|
| 47211514853 | 16 / 4 | 204834.37 | 183422.97 | 228042 | 206800 | 0 / 0 |
| 47211514853 | 64 / 16 | 814793.66 | 737517.81 | 880945 | 808136 | 0 / 0 |
| 47211514853 | 128 / 32 | 1638517.55 | 1480401.21 | 1825229 | 1714934 | 0 / 0 |
| 47212707826 | 16 / 4 | 267814.17 | 243104.27 | 293217 | 268410 | 0 / 0 |
| 47212707826 | 64 / 16 | 1067016.51 | 972984.29 | 1230833 | 1161423 | 0 / 0 |
| 47212707826 | 128 / 32 | 2119869.11 | 1928620.35 | 2270389 | 2089813 | 8 / 3 |

Both runs show lower mean and p99 with optimization; largest workload exceeds half of the 2.667 ms nominal budget and the second run has deadline misses. Hosted timing is not a physical audio guarantee. Together with the Android oscillator comparisons and exact scratch reuse tests, this justifies adopting fixed-point sine, eligible isolated-chain fusion and lifetime-based scratch reuse as the current prototype defaults in Engine::prepare. Explicit comparison constructors retain the original independent/dedicated behavior, so historic benchmarks remain comparable. Windows and offline callers use the new default; Android diagnostic retains its explicit algorithm and execution selection with dedicated scratch to preserve past comparisons. The physical mixed workload and 30-minute native stability check remain open; this is a reversible implementation choice, not a final claim of production performance. Next advance offline throughput verification and GPU editor stress prototype rather than further optimizing identical oscillators.


## Windows scheduled score playback (O3-10b.2b.2a)

PR #315 passed candidate preflight and all four PR workflows. The Windows probe now optionally loads a patch and beat score before opening WASAPI. The ordinary synthetic stress workload remains the default. The native adapter reuses its mono-to-device-channel conversion and the shared core Transport/PlaybackRenderer; no separate musical engine. Score preparation uses the actual device sample rate and rejects notes outside the requested duration before opening the stream. Start with low speaker volume; arbitrary patches are not normalized or limited.

```powershell
cd orbit3/native/windows-stress
cargo build --release
.\target\release\orbit-windows-stress.exe --patch patch.json --score score.json --seconds 10
.\target\release\orbit-windows-stress.exe --patch patch.json --score score.json --seconds 10 --exercise-controls
```

The optional control exercise pauses for 250 ms when approximately half the musical samples have been generated, then resumes. The management thread submits commands and waits for acknowledgements with a three-second timeout; the callback never waits. Scheduled playback ends after the requested musical frame count, not a wall-clock sleep; inactive and terminal blocks are zero-filled. A ten-second additional timeout bounds failure recovery. A short silence grace period allows queued frames to drain, but is not proof of hardware playback completion. Stream teardown precedes controller retirement. The report distinguishes generated musical frames from total device callback frames (including silence), and identifies scheduled score mode. Counters do not measure acoustic latency. Tests exercise exact sample preservation across pause/resume and device tail padding without hardware. The candidate workflow cross-checks the independent Windows Rust crate when its source changes; full Windows CI still runs native tests and produces the executable. Actual device playback, latency, underruns, Android score integration and click-free transitions remain unverified.


## Android scheduled score playback (O3-10b.2b.2b)

PR #316 passed candidate preflight and both applicable PR workflows. The Android diagnostic adds a Play score mode using editable patch and score JSON fields with a quiet example. The existing duration and buffer controls are reused, along with Start/Stop lifecycle and Copy report. The optional automatic pause/resume exercise mirrors Windows; no final Android editor or interactive seek/loop yet. The duration is the number of musical seconds, including rests and tails; the sample rate is negotiated with Oboe. Paste a compatible Orbit 3 patch and beat score (up to 1 MiB each), set duration long enough to contain all notes, start with low media volume. Stress/reference modes remain available and unchanged in DSP semantics. Score mode uses the default optimized engine, not stress comparison algorithm settings.

The Java worker passes UTF-8 bytes through JNI; Rust parses, validates and prepares outside the callback. Distinct opaque controller and renderer handles prevent concurrent mutable access to DSP state. The C++ worker submits and polls commands, with a bounded acknowledgement timeout; the callback only renders and updates bounded counters. It reports generated musical frames separately from device frames, command success and score completion. Zero samples during intentional rests are valid; arbitrary user patches are not normalized. Cancellation or timeout closes the stream before retiring handles. The short drain grace period does not guarantee acoustic completion. Existing native tests remain; the Rust bridge test compares scheduled samples, pause/resume and end padding to the prepared timeline. Candidate verification now checks Android Rust formatting, Clippy and tests on Linux when adapter files change; full Android CI still compiles and packages the JNI/Oboe APK. Hardware playback and underrun measurements remain unverified.
