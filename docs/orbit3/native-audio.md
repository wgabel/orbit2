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
