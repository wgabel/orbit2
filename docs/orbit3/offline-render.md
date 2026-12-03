# Offline rendering

The offline renderer calls the same Engine::render implementation as native playback. It calculates samples as quickly as the CPU and output writer allow, with no audio device or real-time waits. This supports audio export, deterministic tests and future AI composition analysis.

From orbit3:
```sh
cargo run --release -p orbit-cli -- render patch.json output.wav --frames 480000
```

Defaults: 48 kHz, 128 frames per processing block; this example produces ten seconds. `--sample-rate` and `--block-frames` override defaults. The destination must not exist. Preparation validates the patch, sample rate, block size, exact frame count and RIFF size before creating the file. The CLI attempts to remove incomplete output on reported render/write failure (process termination or filesystem failures can leave a partial file). The caller must exclusively own the output path while rendering.

The file is mono 32-bit IEEE float WAV with a fact chunk. It preserves values above full scale rather than clipping or normalizing. JSON stdout reports peak, RMS, count above full scale, sample count, sample rate, preparation time, render time including buffered file writing and analysis, and audio duration divided by render time. Non-finite samples fail the render. The core accepts a caller-owned writer and holds only a block of samples and encoded bytes in addition to the prepared engine; it does not allocate the entire recording. No sequencing or automation beyond existing node semantics yet. Optional Faust instruments require building with `--features orbit-core/faust-instruments`.

Tests check exact WAV bytes across different block sizes for a sine/gain patch, sample statistics, invalid size rejection and CLI refusal to overwrite. This does not yet establish cross-platform bit identity or time-varying instrument equivalence. A separate 60-minute benchmark is the next checkpoint; at 48 kHz the file requires approximately 691 MB of disk space. Keep long benchmarks out of ordinary PR checks.

## One-hour rendering checkpoint

From orbit3, run `cargo run --release -p orbit-core --example offline_duration -- 3600`. Use a smaller integer duration (1–3600 seconds) for quick local checks. The benchmark uses the actual PreparedRender::write_wav path, eight distinct integer-frequency sine voices with gains and outputs (24 nodes), 48 kHz mono float WAV, 128-frame processing blocks and total maximum gain 0.4. At 3600 seconds it calculates 172800000 samples and serializes 691200056 bytes including the header. A counting writer retains only the 56-byte header, counts every write and observes encoded slices without storing a large artifact; physical disk throughput is deliberately excluded. Validate header and payload sizes, bounded write size, no clipping/nonfinite samples and expected RMS 0.1. Report preparation and rendering seconds, times realtime, actual output bytes, signal statistics and largest write. CI also reports peak process RSS for the release executable (not cargo compilation). This checks renderer throughput and memory behavior on a synthetic sustained patch; it is not evidence of full composition rendering, disk performance or native playback stability. The existing CI executes the long checkpoint when its benchmark source changes or on manual verification; ordinary unrelated PRs do not run it. Results pending.

## Measured checkpoint (PR #292)

CI run 47216342917 passed: 172800000 samples, 691200056 WAV bytes, 18.753361817 seconds render time, 0.000047259 seconds preparation, 191.9656 times realtime, peak RSS 2640 KiB, peak 0.399932146, RMS 0.1000000016, no above-full-scale samples, maximum write 512 bytes. Counting writer retained 56 bytes. This run preceded the merge of PR #291 optimized defaults. No disk throughput claim. O3-08b complete; repeat on representative patches after musical feature integration.
