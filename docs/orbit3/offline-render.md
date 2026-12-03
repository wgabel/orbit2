# Offline rendering

The offline renderer calls the same Engine::render implementation as native playback. It calculates samples as quickly as the CPU and output writer allow, with no audio device or real-time waits. This supports audio export, deterministic tests and future AI composition analysis.

From orbit3:
```sh
cargo run --release -p orbit-cli -- render patch.json output.wav --frames 480000
```

Defaults: 48 kHz, 128 frames per processing block; this example produces ten seconds. `--sample-rate` and `--block-frames` override defaults. The destination must not exist. Preparation validates the patch, sample rate, block size, exact frame count and RIFF size before creating the file. The CLI attempts to remove incomplete output on reported render/write failure (process termination or filesystem failures can leave a partial file). The caller must exclusively own the output path while rendering.

The file is mono 32-bit IEEE float WAV with a fact chunk. It preserves values above full scale rather than clipping or normalizing. JSON stdout reports peak, RMS, count above full scale, sample count, sample rate, preparation time, render time including buffered file writing and analysis, and audio duration divided by render time. Non-finite samples fail the render. The core accepts a caller-owned writer and holds only a block of samples and encoded bytes in addition to the prepared engine; it does not allocate the entire recording. No sequencing or automation beyond existing node semantics yet. Optional Faust instruments require building with `--features orbit-core/faust-instruments`.

Tests check exact WAV bytes across different block sizes for a sine/gain patch, sample statistics, invalid size rejection and CLI refusal to overwrite. This does not yet establish cross-platform bit identity or time-varying instrument equivalence. A separate 60-minute benchmark is the next checkpoint; at 48 kHz the file requires approximately 691 MB of disk space. Keep long benchmarks out of ordinary PR checks.
