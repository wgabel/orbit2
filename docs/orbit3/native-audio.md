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
