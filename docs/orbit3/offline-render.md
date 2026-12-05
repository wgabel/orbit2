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


## Sample-clock parameter events (O3-10a)

Optional `--events events.json` accepts a JSON array sorted by nondecreasing absolute sample frame at the chosen render rate:

```json
[
  {"frame": 0, "node": "osc", "parameter": "frequency", "value": 220},
  {"frame": 24000, "node": "osc", "parameter": "frequency", "value": 330},
  {"frame": 48000, "node": "gain", "parameter": "gain", "value": 0}
]
```

`cargo run --release -p orbit-cli -- render patch.json output.wav --frames 72000 --events events.json`

Use an existing oscillator/gain/output patch with node IDs osc and gain. At 48 kHz these edits occur at 0, 0.5 and 1 second. Events take effect before the specified sample; simultaneous events run in input order. The schedule must use reachable parameters and valid values (including oscillator Nyquist limit). Out-of-order events, invalid targets, and events at or beyond the requested frame count reject preparation before destination creation. The document remains unchanged.

The core Timeline owns the prepared engine and resolves all event targets before rendering. It reuses the existing immediate parameter setter and render implementation, splitting blocks only at event boundaries. No locks, allocations, deallocations, graph rebuilds, IO or string lookups in Timeline::render; work scales with samples and events actually encountered. Empty render is a no-op, oversized blocks and clock overflow are rejected before state changes. DSP phase persists across boundaries. The immutable event list and engine must be retired outside the audio callback. This is a reusable sample-clock foundation, not a live transport, beat sequencer, envelope or smoothing implementation. Abrupt gain/frequency changes may cause audible discontinuities; dense schedule callback costs and native integration remain unverified. No new UI or audio backend. Tests cover exact frame boundaries, simultaneous event order, block-size independence, validation, CLI file safety and allocation-free scheduled rendering. Physical performance roadmap entries remain open.


## Beat-based note sequencing (O3-10b.1)

PR #311 merged after all four verification workflows passed. Use `--score score.json` instead of `--events`; the score compiler produces the same validated sample timeline, without an additional DSP engine. A score specifies integer BPM (1–1000), 960 ticks per quarter-note beat, and monophonic tracks bound to existing graph nodes. Absolute tick conversion uses integer arithmetic and nearest-sample rounding (ties up), so rounded beat durations never accumulate drift. MIDI 69 is A4 at 440 Hz, velocity is 1–127. Gain voices use velocity/127 as the gain; binary gated instruments ignore velocity for now and require a low-gate sample between notes. Every track starts with its level at zero; graph voices not assigned to a track are unchanged.

Example for an oscillator connected through a gain node to an output, with node IDs osc and gain:

```json
{
  "bpm": 120,
  "tracks": [
    {
      "voice": {"kind": "gain", "pitch_node": "osc", "gain_node": "gain"},
      "notes": [
        {"tick": 0, "duration_ticks": 480, "midi": 60, "velocity": 80},
        {"tick": 480, "duration_ticks": 480, "midi": 64, "velocity": 80},
        {"tick": 960, "duration_ticks": 960, "midi": 67, "velocity": 90}
      ]
    }
  ]
}
```

`cargo run --release -p orbit-cli -- render patch.json output.wav --frames 48000 --score score.json`

At 48 kHz the example lasts one second. A note may end exactly at the exclusive render boundary; its final note-off is then unnecessary. Invalid duration, out-of-order/overlapping notes, duplicate parameter ownership, invalid MIDI/velocity, out-of-render notes and unsupported runtime targets reject the render before opening a file. Tracks can play concurrently using separate graph voices; no automatic voice allocation or musical graph mutation. Gate voice binding is `{"kind":"gate","instrument":"bar"}` for a supported instrument with frequency and gate parameters. The existing timeline validates reachable parameters and sample-rate-dependent limits. Connecting the specified gain to the intended oscillator is the caller's responsibility. Abrupt gain changes may click; envelopes and smoothing are later work. Constant tempo only, no tempo map, loop, live transport, play/pause, seek or time signatures yet. All compilation and sorting occur off the audio thread. Native scheduling and physical verification remain separate roadmap work.


## Playback transport (O3-10b.2a)

PR #312 merged after all four verification workflows passed. Transport wraps the existing prepared Timeline with a finite duration and Ready/Playing/Paused/Stopped/Finished states. The exclusive audio owner applies controls between render calls; no allocation, locks, IO, graph rebuild or string lookup during control or rendering. Paused state freezes musical samples and DSP state, returns silence, and play resumes at the same sample. Stop is terminal and retains the last rendered position for diagnostics. At the exclusive duration boundary the remainder of the device block is zero-filled, then playback is Finished. Both terminal states reject play until a fresh transport is prepared outside the callback; restart resets all DSP state, rather than rewinding only the event cursor. Oversized blocks reject before touching state or output. The playhead reports generated, not audible, position.

Headless diagnostic (not a device player):

```sh
cargo run --release -p orbit-cli -- playback patch.json score.json --frames 48000
```

Send newline-delimited JSON commands on stdin: {"command":"play"}, {"command":"render","frames":128}, {"command":"pause"}, {"command":"status"}, {"command":"stop"}, {"command":"restart"}. A render command returns the advanced sample count, peak and status; it does not play sound. Each command returns one JSON record. Restart prepares a new transport with the same patch and score before replacing the old one; the new state is Ready at zero, requiring Play. Invalid requests leave state unchanged. The application owns the reusable pull buffer; no extra buffer in Transport. Core tests compare uninterrupted versus paused/resumed samples, terminal silence, invalid blocks and reset by fresh preparation. The existing allocation test now exercises both scheduled events and transport controls. No device callback integration, thread-to-thread control queue, live tempo changes, seeking, looping or click-free fades yet. Native scheduling and physical verification remain open.


## Bounded playback command delivery (O3-10b.2b.1)

PR #314 merged after successful candidate and full PR verification. The shared core playback channel transfers a prepared Transport to the exclusive audio owner and a controller to the application owner. The single-slot atomic mailbox holds one outstanding Play/Pause/Stop request until its acknowledgement is collected. Busy is explicit: the application must poll and retry, not silently overwrite or drop commands. The audio renderer checks the block size first, consumes at most one command before rendering each valid block, and acknowledges Applied or RestartRequired. Applied means the transport accepted the command (including idempotent no-ops), not that the hardware has played the affected samples. The controller cannot access DSP state; status is audio-owner-only until a separate telemetry contract is introduced. No command allocation, lock, spin loop, wait, graph rebuild or IO. Both endpoints must remain live until callbacks cease; create and retire them outside the callback. Restart is still fresh preparation on the application thread, not an in-callback allocation. Only one outstanding request is intentionally supported to bound work and preserve explicit backpressure. No device adapters changed: existing WASAPI/Oboe stress probes continue to measure their original workloads. Native integration, device timing, status telemetry and smoothing remain open. Tests cover ownership transfer between threads, backpressure, rejected blocks, terminal rejection and allocation-free command delivery alongside scheduled events.
