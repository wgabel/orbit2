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
