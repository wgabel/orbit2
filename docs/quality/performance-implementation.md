# Performance monitor implementation and collection contracts

[Architecture overview](../architecture/overview.md) · [Roadmap](../roadmap/overview.md)

Related: [performance](performance.md) · [dsp engine](../audio/dsp-engine.md) · [testing](testing.md).

## On-demand collection

Follow-up to 7.3.1–7.3.3 ([PR #76](https://github.com/wgabel/orbit2/pull/76), merged). This lifecycle supersedes earlier component-lifetime and page-lifetime descriptions below.

- The default closed toolbar button reads **Performance · Off**. Only opening the panel creates the editor frame sampler, PerformanceObservers, one-second interop polling loop, browser runtime diagnostics and application operation tracker. Closing with the button, closing the mobile More sheet or disposing the workspace cancels and releases them. Rapid reopen waits for prior cleanup.
- Opening during existing playback seeds a new local underrun baseline and reports current graph/program and runtime resources. It does not invent historical compile times, errors or counters for operations that started while closed. Closing invalidates the session, including in-flight preparation timing; reopening creates fresh history and counters. Stop while open still freezes audio totals; a new Play starts a fresh audio/application playback baseline.
- Compiler complexity metadata is derived during necessary graph traversal/emission, without separate diagnostic graph scans. Playback state, musical clocks, parameter modulation telemetry and signal analysis necessary for normal operation stay independent of the monitor. No new DSP routes or audio-thread profiling are introduced.
- When open, hidden-tab editor sampling and snapshot reads remain paused as before. Browser operation outcomes and application timings are scoped to the open session; reset session counters affects only its audio underrun baseline.
- Regressions: closed playback performs no playback-stat reads, passes no factory timing object, and produces no graph diagnostics; reopening mid-play starts fresh; a replacement initiated in an earlier session cannot contaminate a new one. Published browser smoke covers default Off, open/close, reopening during sound and closing via mobile navigation.

<a id="phase-731--passive-monitor-in-review"></a>

## Phase 7.3.1 — Passive monitor (implemented)

Implementation: [PR #53](https://github.com/wgabel/orbit2/pull/53). `AudioPerformanceMonitor.js` is owned by the shared AudioEngine. It takes a local baseline when a logical playback is accepted, keeps it through structural replacement and freezes totals when the last active logical lifetime ends. Overlapping lifetimes share context-global statistics; startup compilation and later idle time are excluded. The monitor samples only the current context, never creates/resumes it or invokes the browser's reset method. Missing, throwing, invalid or decreasing counters yield unavailable or a new baseline; the missing fraction requires two valid counters with the same baseline interval and a positive denominator. A reset only changes the local epoch. The UI's read-only `IAudioPerformanceSource` resolves to the existing BrowserAudioEngine singleton; `AudioPerformanceSnapshot` has nullable numeric fields and explicit units. The workspace owns one PerformanceMonitor independent of nested canvas keys; one cancellable sequential 1 Hz observer reads a batched snapshot, with the hidden-document guard skipping stats collection. A hidden view retains its last foreground sample until the next foreground poll; it does not request any analyzer or add any worklet. Reset is scheduled on the same observer to avoid overlapping interop calls. Neither viewing nor resetting changes graph state, transport, history, compilation, or audio settings.

Read the [practical usage and limitations](performance-metrics.md#phase-731--passive-performance-monitor-in-review). Browser context latency is an estimate; DSP load, extended operation history and musical timing metrics remain planned; 7.3.3 covers editor FPS. Compilation/runtime stages are addressed by 7.3.2 below. No claim of device-specific underrun coverage or exact render capacity is made. Metrics availability is determined at runtime.

<a id="phase-732--compilation-and-runtime-diagnostics-in-review"></a>

## Phase 7.3.2 — Compilation and runtime diagnostics (implemented)

[PR #56](https://github.com/wgabel/orbit2/pull/56). `GraphPerformanceTracker` keeps a fixed-size immutable application snapshot per active root graph and the most recent root lifetime for stopped display. Source generation uses Stopwatch around the compiler call (including flattening, dependency analysis, source and manifest generation). Each build is counted even when it produces identical source or fails. Base/control-only updates do not call the compiler; a source-identical structural edit increments source builds and reused updates without starting a new worklet. Control timing measures the engine call round trip, not sample application. Application applied revision follows the existing playback service acceptance policy (initial Play is observed as Playing; replacements return after the retiring voice completes). Prepared program revision can differ from an applied base-only revision. Failed or superseded operations cannot replace accepted program counts; the last-operation label is revision-qualified. Counters restart per root Play and the last aggregate remains after Stop. No unbounded per-patch history.

`FaustGraphProgram` includes reachable leaf nodes (excluding master and synthetic routes), reachable synthetic boundary routes, and flattened edges feeding reachable nodes. These are compiler-derived counts, not individual Faust calculations or CPU usage. The monitor juxtaposes existing recursive authored counts (including wrappers/racks and disconnected nodes) with last prepared/accepted program counts, application controls (parameter and audition controls, not host-only selectors), and output channels.

In the browser, `RuntimeDiagnostics` starts an attempt on Play or a replacement admitted by the engine, captures generation/revision, and records worker request round trip, worklet creation and parameter binding around existing factory boundaries. Round trip includes lazy worker startup, queue and transfer: no cache inference or worker-internal compute time. Acceptance is when the new voice's playback/crossfade has been scheduled; completion includes old-voice retirement for a replacement, not the logical playback lifetime for Play. Scheduled fade duration is reported separately. Stale or cancelled preparation cannot overwrite the last accepted record. Pending includes accepted crossfades until completion. Last attempt (newest started) and last accepted voice are retained as constant-size event records; counters aggregate accepted, failed, superseded and cancelled attempts. Superseded/cancelled C# requests skipped before reaching the browser are only in application totals. Runtime errors from managed worklet processorerror events are counted separately without changing playback policy.

Current/retiring worklets are managed voice instances, excluding not-yet-connected preparations and auxiliary transport/action worklets. Output channels are allocated channels across those instances (including signal observation channels), occupied auxiliary slots and capture leases come from the existing capture objects. No new capture or profiling path. Browser operation counts are page-lifetime/context-level, not per patch; Reset session counters only resets the 7.3.1 underrun baseline. The latest accepted and attempted operations carry generation and revision, scoped independent of C# source-build totals. A 1 Hz shared monitor observes these metrics using the same existing passive interop call plus synchronous application snapshot. Worker internal queue/init/compile timing, vendor cache hit, exact DSP load/headroom, broad operation history/export remain explicitly separate follow-ups. Editor responsiveness is addressed in 7.3.3.

<a id="phase-733--editor-responsiveness-in-review"></a>

## Phase 7.3.3 — Editor responsiveness (implemented)

[PR #57](https://github.com/wgabel/orbit2/pull/57). The shared workspace PerformanceMonitor imports `wwwroot/js/editorPerformance.js` and owns one browser collector for the component lifetime, independent of the audio context, selected nested canvas, panel visibility or playback. All per-frame observations remain in browser JavaScript; the existing sequential one-second UI poll reads an immutable projection and updates only the monitor. Separate exception handling keeps audio diagnostics available if editor measurement fails and vice versa. No changes to the DSP, graph, history/undo, persistence, transport or analysis routes.

`requestAnimationFrame` collects intervals with the browser's monotonic timestamp; FPS is completed interval count divided by their summed duration, not a fixed 60 Hz target. The rolling window includes intervals completed in the last 5 s (including a stall longer than the window, so it cannot disappear unreported). Nearest-rank median/p95/max report the observed gaps, not GPU rendering time. The fixed-capacity ring holds up to 4,096 intervals. Allow a settling window after starting. Unsupported rAF is distinct from a supported sampler collecting its first interval.

Feature-detect `PerformanceObserver.supportedEntryTypes` for `longtask` and `long-animation-frame` independently; register non-buffered observers. Count completed entries, summed duration and maximum within the same window (each event counted in full). Long-task time above 50 ms is the sum of each task's duration minus 50 ms, clipped at zero, **not** a page-load Total Blocking Time score. Both entry types may describe overlapping work; do not sum them. Each type has a 512-entry ring. No entries is zero only where supported; unsupported/failed observers yield null. Longest event is unavailable when no events occurred.

Keep the latest 120 valid foreground FPS/p95 summaries at no more than one per second; expose sample count, lowest FPS and worst p95. Window summaries overlap; history is not independent raw samples or a continuous trace. Visibility change cancels rAF, disconnects observers, clears both frame/event rings and history, and starts a fresh epoch on return; old callbacks cannot contaminate it. Component disposal also removes the visibility listener and releases interop references. No autoscaling, quality throttling or device comparison claims.

## Phase 7.3.4 — Profiling baseline (implemented)

[PR #58](https://github.com/wgabel/orbit2/pull/58). See [runnable benchmark contract](dsp-profiling.md#phase-734--benchmark-baseline-in-review). The C# probe constructs and restores ordinary graph documents; the pinned Faust compiler and WASM offline renderer measure the actual generated program separately from source generation and factory/instance stages. Chromium CDP measures the browser renderer in a fresh published-app context; unsupported or non-advancing measurements are unavailable. Existing production AudioWorklet creation/parameter timing is host-side, not computation timing. No validated low-overhead wall-clock compute hook has been established in the pinned runtime, so the production monitor still reports DSP load/headroom as Not measured. No production path or security-policy changes.

## 6. Implementation architecture

### 6.1 Existing integration points (reviewed main)

| Area | Existing integration point | Performance responsibility |
|---|---|---|
| Application ports | `src/Orbit.Application/Interfaces/IAudioEngine.cs`, `IAudioClock.cs` | Reuse existing runtime identity/clock; add optional diagnostics-specific port rather than making every audio engine implementation provide unsupported metrics |
| Playback policy | `src/Orbit.Audio/Playback/FaustGraphPlaybackService.cs` | Accepted revisions/generations, C# source generation, live vs structural updates; capture operation timings |
| Compiler | `Orbit.Audio/Compilation/FaustGraphCompiler` and graph flattener/dependency order | Reachable leaf count, control manifest, output channels, compile time; omit synthetic adapters from node counts or label separately |
| Browser adapter | `src/Orbit.Infrastructure/Audio/BrowserAudioEngine.cs` | Narrow read-only interop through the existing versioned audio module |
| JavaScript composition root | `src/Orbit.Infrastructure/wwwroot/audio/audio.js` | Wire diagnostics collaborators, export one small diagnostics snapshot call |
| Shared context lifecycle | `audio/Components/AudioContextManager.js`, `AudioClock.js` | Read current context without creation/resume; sample rate, state, latency, optional playback stats |
| Runtime orchestration | `audio/AudioEngine.js`, AudioVoice/AudioEnvelope | Logical playback lifetime, accepted current/retiring voices, replacement and worklet error observations |
| Faust compilation | `audio/Faust/FaustCompilerClient.js`, `FaustCompilerWorker.js` | Request IDs, queueing, compiler initialization and request latency, errors and cache knowledge |
| Factory | `audio/Faust/FaustNodeFactory.js` | Worklet creation, parameter binding and initialization measurements |
| Analysis | `audio/Components/SignalCapture.js`, existing visualization/scope/FFT services | Active unique tap channels, analyzers, leases and visible views; cost sampling only in diagnostic mode |
| UI composition | `src/Orbit.UI/Program.cs`, `GraphPlaybackControls.razor(.cs)`, `GraphWorkspace.razor(.cs)`, shared transport toolbar and design tokens | One service/component, panel and display cadence; no direct Faust or browser dependency in Razor |
| Tests | `tests/Orbit.Domain.Tests/FaustGraphPlaybackServiceTests.cs`, `tests/audio/AudioEngine.test.mjs`, `FaustCompilerClient.test.mjs`, `SignalCapture.test.mjs`, compiler/probe and published UI tests | Extend existing suites; follow real project layout and naming at implementation time |

The current playback UI observes transport/effective telemetry about every 40 ms during playback, and the existing signal capture is bounded (maximum nine channels including master and 32 leases per voice in the reviewed implementation). Reuse that architecture; adding a performance read for every existing high-frequency meter tick would be unnecessary. Display performance snapshots at independent slower cadence. A current and retiring worklet can coexist during the existing 50 ms crossfade; report both rather than suggesting that only one DSP voice is active.

### 6.2 Contract and dependency direction

Introduce proposed interfaces/records under existing framework-neutral Application boundaries; names below are proposals and should follow existing project conventions. Keep Domain free of browser diagnostics and performance history. Do not change the persisted patch schema to carry a running session's timings.

```mermaid
flowchart TD
    U[Performance indicator and panel] --> S[Application diagnostics service]
    S --> P[Performance snapshot port]
    A[Graph playback and compiler] --> S
    P --> B[BrowserAudioEngine adapter]
    B --> M[Browser metrics collector]
    M --> C[Existing AudioContextManager]
    M --> E[AudioEngine and node factory]
    M --> F[Compiler and analysis metrics]
```

Candidate ports:

- `IAudioPerformanceSource.GetSnapshotAsync(CancellationToken)`: optional passive browser audio statistics and runtime resources; context/generation-aware. Browser adapter can implement this alongside IAudioEngine, IAudioClock and ISignalCapture; register the same singleton through the interface in Program.cs.
- Application `IPerformanceDiagnosticsService`: merges valid browser, compiler and editor metrics; immutable snapshot/epoch, reset baseline, read bounded history, report export. Owns status/freshness/aggregation policy. Use dependency injection and deterministic fake clock in tests.
- `IPerformanceEventSink` or equivalent narrow metrics recorder: record compile/replace/command events at operation boundaries; use no-op sink by default where profiling disabled, never block successful playback on a metrics write.
- Presentation projection computes display labels/warnings without graph changes; UI owns accessibility, panel visibility and user actions. Browser-only editor metrics collector owns PerformanceObserver/rAF lifecycle, not musical or graph semantics.

Do not use IJSRuntime in Domain, graph compiler or UI view logic. Keep JavaScript composition in audio.js and small testable modules in Infrastructure; use versioned module-path conventions. A new diagnostics module must ship in the versioned deployment tree and lazy-load consistently with existing files.

### 6.3 Snapshot and event model

Use a single immutable, small, versioned snapshot passed at display rate; no audio samples, private patch names or unbounded lists in it. Use nullable numeric fields or structured values carrying availability. Keep unit suffixes in contract names (Ms, Hz, Frames, Bytes, Percent). All numeric values must be finite except a specially representable dBFS silence state.

Example JSON shape, for design discussion (all numeric values illustrative):

```json
{
  "schemaVersion": 1,
  "sessionId": "local-diagnostic-epoch",
  "contextGeneration": "current-audio-context",
  "playbackGeneration": "accepted-voice-generation",
  "graphRevision": 42,
  "sampledAtMonotonicMs": 126550,
  "state": "playing",
  "audio": {
    "sampleRateHz": 48000,
    "quantumFrames": null,
    "baseLatencyMs": 4,
    "outputLatencyMs": 8.4,
    "estimatedPipelineLatencyMs": 12.4,
    "underrunEvents": 0,
    "underrunDurationMs": 0,
    "playbackDurationMs": 30000,
    "renderCapacityPercent": null,
    "dspLoadAvailability": "unsupported"
  },
  "editor": {
    "fps": 60,
    "frameTimeP95Ms": 16.7,
    "windowMs": 5000,
    "longTasks": 0,
    "availability": "available"
  },
  "lastCompilation": {
    "operationId": "example-compile-id",
    "requestedRevision": 42,
    "sourceGenerationMs": 8,
    "workerRoundTripMs": 184,
    "workletCreateMs": 21,
    "result": "accepted",
    "cacheHit": null
  },
  "resources": {
    "editableNodeCount": 65,
    "reachableLeafCount": 42,
    "activeVoices": 1,
    "retiringVoices": 0,
    "activeAnalyzerChannels": 4
  }
}
```

An operation event records stable operation ID, operation type, requested revision, monotonic start/end or duration, attempted vs accepted generation, result (accepted, reused, superseded, cancelled, failed), optional known cache state and scoped timings. Do not conflate context-global statistics with voice-specific measurements. For context statistics use context identity and collection epoch, and attribute to a patch only with a clearly labeled session time range. For voice-specific measurements require generation and revision validity.

The snapshot is not a graph change-set, never enters PatchHistory, and must never be used to control oscillator state or BPM. A benchmark report is a separate versioned artifact. If optional metric data is missing, deserialization must not turn it into a default zero. Treat a snapshot error as an unavailable/stale diagnostics state; audio actions must continue.

### 6.4 Collection lifecycle and bounded overhead

- Create one collector per shared audio engine/session; reuse AudioContextManager.getCurrentContext, never getRunningContext for read-only operations.
- Context created on Play, not on opening the monitor. Stop/reset may leave an existing context around: display stopped state and freeze the completed session summary; start a new local baseline on next accepted playback.
- Timers/callbacks use cancellation/disposal on component replacement, navigation, hidden tabs and service shutdown. Keep samples ordered and avoid overlapping interop reads. An old async result cannot overwrite a cleared/reset or new-session view.
- Default to 1 Hz, one batched interop call for audio stats, one small immutable view update if changed. UI sampler measures foreground cadence using rAF but throttles aggregation/publication independently. Do not run the 1 Hz sampler as a musical timer.
- Avoid per-sample/per-quantum messages, logging, allocations, dictionary creation, sorting or interop. Reuse fixed-size buffers and aggregate counters/histograms outside the audio callback. If a timed DSP probe can safely run, use carefully sampled quantum measurements, fixed counters and bounded batch publication from the render thread; prove overhead before enabling it.
- Suggested initial history cap: 120 snapshots at 1 Hz and 100 recent operation events; upper bounds are configurable constants, not unlimited storage. Long-session reports use totals, bounded histograms or explicitly downsampled histories, not raw per-frame logs.
- No additional active analyzers or observation leases purely for the monitor. Consume existing capture counters and use any existing valid master meter rather than creating a hidden audio path.
- If the user enables advanced profiling, collect a separately identified short session, show that overhead exists and compare against passive-mode A/B results. Inactive/hidden profiling must stop.

## 7. Metric collection and measurement contracts

### 7.1 Audio reliability and session counters

At the start of accepted root playback (or explicit Reset counters), sample valid cumulative counters as a baseline. On each later valid snapshot:

```text
sessionUnderruns = currentUnderrunEvents - baselineUnderrunEvents
sessionMissingMs = 1000 × (currentUnderrunDurationSeconds - baselineSeconds)
sessionElapsedMs = 1000 × (currentTotalDurationSeconds - baselineTotalDuration)
missingPercent = 100 × sessionMissingMs / sessionElapsedMs, if elapsed > 0
```

Example: baseline 12 prior underrun events and 0.024 seconds missing; current event count 15 and missing duration 0.030 s after 60 seconds of valid total playback. The session exposes 3 new events and 6 ms missing, or 0.01% of that interval. It does not say "15 glitches in this patch".

Counter decrease, context change, missing fields or invalid denominator means rebaseline/reset or mark unknown; do not produce a negative count. Observe current context identity, not graph revisions alone. Continue context-level counters across ordinary accepted structural replacements within the same playback session. If playbackStats isn't updating, indicate last observed time where meaningful; identical values may also be a valid unchanged counter. Use reported context state and feature support, not timer guesses, to distinguish inactive data. Report processorerror/compile/stale/cancelled events separately; a DSP exception is not an underrun event.

### 7.2 Audio latency and keyboard timing

For context output estimates, convert seconds to milliseconds once. If base = 4 ms and output = 8.4 ms, estimated audio pipeline = 12.4 ms. This is not key-to-speaker latency. If only output is available, show that value with its correct label and leave the combined estimate unknown.

The Note Source (7.2.3) and live pitch controls (7.2.8a–c) are implemented; the end-to-end instrumentation is still planned. The Android user reported residual delay even on a fast playable instrument. Note Source pointer-down sends a note through the C# service and browser interop to the generation-qualified worklet action lane, with no per-note compilation. The context currently uses browser defaults, and visual pitch telemetry is refreshed about every 40 ms. Measure input admission/application separately from that display cadence, audio output buffering and audible envelope onset. Compare built-in/wired versus Bluetooth output, physical versus touch input, and a minimal gated oscillator versus an instrument with known attack. Collect repeated median/p95 data before changing the context latency hint or introducing a faster event path.

Instrument a representative note-on or latched pitch action:

1. Capture the input timestamp on the browser monotonic timebase (event dispatch timestamp, plus handler receipt time where useful). Track a scoped action ID and performance target; do not persist individual musical inputs in diagnostic reports by default.
2. Measure dispatch to C# application and interop message accepted. Distinguish dispatch-to-ack round-trip from one-way latency; C# completion does not establish sample application.
3. For a supported event bridge, capture the first render frame where the accepted action takes effect. Generation/sequence IDs prevent stale acknowledgments. Scheduled sequencer messages also carry intended frame or timing position.
4. Convert applied frame to audio context seconds (with the established frame origin), then map close to the current output via the browser timestamp pair:

```text
estimatedOutputPerformanceMs =
    timestamp.performanceTime +
    1000 × (appliedContextTimeSeconds - timestamp.contextTime)
estimatedEventToOutputMs =
    estimatedOutputPerformanceMs - inputPerformanceTimestampMs
```

Do not extrapolate long distances from old timestamps; reject when unavailable, context suspended, timestamps invalid or mapped latency implausible. Use timing from the same monotonic origin, and avoid adding the previously reported pipeline latency to a timestamp already mapped to output time. Compare repeated events as median/p95. A physical key-switch-to-ear measurement requires external equipment; for serious validation use an audio loopback/cross-correlation and a known stimulus, disclose hardware/driver path and distinguish microphone/ADC delay from output latency. Do not request microphone access routinely.

For scheduled events:

```text
frameError = appliedFrame - intendedFrame
errorMs = 1000 × frameError / sampleRateHz
```

A 48-frame error at 48 kHz is 1 ms. Deterministic internally generated sequencer events can target exact sample boundaries with fractional remainder handling. Incoming live host messages may initially be bounded by render-quantum scheduling; record the actual applied timing, not a promise of exact keyboard-to-sample alignment. Quantization intentionally schedules a recorded onset to the chosen slot; timing error is relative to the quantized target, not the original imprecise note time.

### 7.3 Compilation and replacement measurements

The current FaustCompilerClient lazily opens a worker, serializes compilation work in the worker, and vendor factories are cached by source hash. FaustGraphPlaybackService may avoid compilation for base-only edits or source-identical changes. AudioEngine prepares a replacement voice and crossfades it before disposing the retiring voice. Capture stages at existing boundaries, rather than timing a PlayAsync task which represents the entire logical playback lifetime.

Use separate staged measurements:

- C# generation of Faust source and manifest.
- Worker creation/startup, compiler initialization/asset load when distinguishable.
- Worker queue wait and actual compiler-call duration measured inside worker; a worker can return its own durations, not absolute timestamps assumed to share a clock origin.
- Request-to-reply round trip measured in client (includes waiting and message transfer). Classify cache hit only when explicitly exposed, not by assuming "fast means cache".
- Worklet creation and validated initial parameter binding.
- Replacement request-to-accept/first scheduled start; scheduled fade length and actual completion separately. Existing replacement method awaits old voice disposal, so its elapsed time includes transition.
- Base-only control update and source-identical graph edit: show "Reused existing DSP" without incrementing real compile count. Failed, cancelled and superseded attempts count separately and cannot overwrite the latest accepted revision's display.

Example timeline (illustrative):

```text
0 ms request edit       8 ms source built
       8–192 ms worker round trip
     192–213 ms worklet preparation
     213 ms new graph scheduled
     223–273 ms scheduled complementary crossfade
     273 ms old voice retired
```

The last compilation = 184 ms round trip, not 273 ms. Total replacement = 273 ms including scheduling and fade in this example. Existing audio keeps playing until the prepared replacement is accepted; a slow compile is not the same as increased steady-state output latency. Avoid double counting nested timings in aggregate totals.

Track C# source generation separately using Stopwatch; use injectable clock/time provider for JS components. Record only bounded aggregates and use timestamps at lifecycle boundaries. Observe replacement count, success/failure, skipped source-identical changes, and time spent with multiple simultaneous voices. Measure long-patch compile behavior under rapid routing edits; stale worker completions must retain existing last-good-graph handling.

### 7.4 Editor responsiveness and resources

Use a lightweight rAF sampler while the document is visible. FPS = completed observed frame intervals / elapsed seconds across a foreground window (e.g. 5 s). A frame gap is time between callbacks, not directly GPU render execution time; a large gap may represent a missed rendering opportunity. Track median/p95/max gaps and optionally a count above multiples of the nominal display cadence. Avoid fixed 60 FPS assumptions; a 60 Hz display gives about 16.7 ms per interval, 120 Hz about 8.3 ms. Resize observers, layout recalculations, component rendering, JavaScript and C# work may affect the gap.

Use PerformanceObserver only for supported entry types. Track long task count, total observed blocking duration and worst entries, separately from audio. Do not include hidden-tab gaps in statistics. An FPS sampler must not cause full component rerenders on each callback; aggregate and publish slowly.

For complexity and resources, count:
- Total editable nodes in current canvas and root tree separately.
- Reachable leaf DSP entities and edges in the compiled flattened program, synthetic boundary expressions separately when relevant. Unconnected graph nodes are not equivalent to audible/emitted nodes; analyzer-only reachability may need future explicit accounting.
- Number of controls, passive meters and observation channels.
- Current/retiring worklets in the browser voice sets; use "worklets/runtime voices" here rather than musical voice count until polyphony exists.
- Unique analysis channels, distinct capture leases, visible renderer instances and active FFT sizes/rates. An oscilloscope and FFT can share an observation buffer.
- Known cache/factory counts and bounded resources where actually accessible.

No exact per-node CPU percentage is obtained from these counts. They explain complexity and support comparisons. For memory, prefer observable retained resources and trends; use supported, explicitly scoped browser measurements or DevTools heap profiles. C# managed memory, JS heap and WASM linear memory are not interchangeable and browser-native allocations may be invisible. Test repeated start/stop, replacement, workspace navigation and expand/collapse cleanup.


## Stopped patch-load timing

Phase 7.3.9-S8a records the reported roughly 20-second delay before Play separately from audio compilation. Explicit JSON imports and named opens collect one bounded monotonic stage report only, without starting the playback monitor, polling, changing the patch or adding DSP work. The patch manager exposes successful-operation `data-patch-load-id` and `data-patch-load-stages` attributes; a failed attempt clears the previous source report and does not advance the ID. Stages are milliseconds: file read/decode and deserialization (named read and deserialization combined), preparation, graph restoration including validation/session snapshot, navigation creation, transport reset, recovery serialization/storage, workspace swap, modulation ranges, finalization and completion. Browser automation measures import wall time through Ready, expected canvas counts and two animation frames; this includes driver overhead and is not an exact compositor paint or input-latency measurement. Startup recovery and failed-operation timings are outside this first slice.

The existing published quick smoke imports its already saved native fixture and verifies finite stage values. Add the `patch-load-profile` PR label to opt into a bounded matched comparison in that same browser: 53 nodes, identical common graph, connections and layout coordinates, seven disconnected oscillators versus seven disconnected native sequencers. Both fixtures are derived from actual native saved nodes; this isolates parameter-heavy restoration rather than representing a musical mix. Three alternated imports of each retain per-run timings, counts, file hashes and a job summary; no timing threshold or routine extended workload. This does not substitute for the actual Glass Tide/Android workload. Do not optimize the suspected duplicated range traversal or remove validation until timing identifies a meaningful bottleneck. Initial local Python parse/validation measurements are not native timings. Native browser measurements are recorded below; physical-device verification remains pending.

### S8a hosted baseline and S8b candidate

[PR #254](https://github.com/wgabel/orbit2/pull/254) merged; [published Chromium job](https://github.com/wgabel/orbit2/actions/runs/46528945481/job/142239363153) passed with `ORBIT_PATCH_LOAD_PROFILE=1`. Playback remained stopped during all seven imports. Three samples per matched fixture, median milliseconds (independent stage medians need not sum to median wall time):

| Stage | 53 nodes, 460 parameters | 53 nodes, 2,273 parameters |
| --- | ---: | ---: |
| Read file | 44 | 140.2 |
| Deserialize | 27.2 | 84 |
| Prepare | 107.2 | 123.4 |
| Graph restore | 27.3 | 200.2 |
| Navigation | 1.1 | 0.7 |
| Transport | 0.5 | 0.6 |
| Recovery write | 20.3 | 48.4 |
| Workspace swap | 0.1 | 0.1 |
| Modulation ranges | 3.2 | 5.8 |
| Finalize | 233.9 | 222.7 |
| Completion | 0 | 0.1 |
| Wall | 686.0 | 1,048.9 |

Wall samples: control 686.0/689.3/631.9; sequencers 1,110.5/1,048.9/950.1. Graph-restore samples: control 30.2/22.3/27.3; sequencers 211.0/200.2/186.1. The five-node smoke import took 222.7 ms. Finalization includes synchronous component/render work but is not isolated paint time. The 53-node fixtures share four connections and have 72,854/240,385 bytes. Neither reproduces the connected Glass Tide graph or the reported Android 20-second delay. Range analysis was only a few milliseconds, so removing its duplicate traversal is not the first optimization.

S8b targets the repeated discrete-choice definition checks during factory construction and saved identity restoration. Native sequencer step choices are strictly increasing (130 note codes, 102 velocity choices and 91 timing choices per slot, plus smaller choices). Replace the general duplicate-set allocation with a one-pass ordered check and retain the existing distinct-value fallback for unordered lists. Continue validating every definition, exact base value, identity, port and edge; do not cache potentially mutable choice collections or skip validation. Focused tests cover ordered/unordered uniqueness, invalid choices and saved inactive-step value rejection/identity round trip. Reuse the labeled stopped import comparison. The browser fixtures use freshly generated native identities each run, so compare fixture shapes and timing distributions; hosted runner-to-runner variation prevents a strict paired performance claim. Candidate hosted timings are recorded below; Android results are pending.

#### S8b verification and measured result

[PR #255 corrected run](https://github.com/wgabel/orbit2/actions/runs/46537168476) passed preparation (317 domain and 200 presentation tests) and [published Chromium smoke](https://github.com/wgabel/orbit2/actions/runs/46537168476/job/142267832296) with all seven stopped imports. Earlier [failed run](https://github.com/wgabel/orbit2/actions/runs/46533020978/job/142253286256) timed out after the five-node import; harness now waits for enabled file input and Ready, uses unique filenames, and reports application rejection and timeout state. A readiness race was plausible, not conclusively diagnosed.

| Fixture / metric | S8a median (ms) | S8b median (ms) |
| --- | ---: | ---: |
| Control graph restore | 27.3 | 20.7 |
| Sequencer graph restore | 200.2 | 140.9 |
| Control wall | 686.0 | 720.4 |
| Sequencer wall | 1,048.9 | 1,042.5 |
| Sequencer finalize | 222.7 | 233.2 |

S8b restore samples: control 24.2/20.2/20.7; sequencers 147.9/140.9/124.5. Wall samples: control 720.4/742.4/674.4; sequencers 1,100.4/1,042.5/939.7. Same fixture shapes, independently generated identities and hosted runs; observed sequencer restore reduction 29.6%, end-to-end wall reduction 0.6%. This is evidence of a narrower improvement, not controlled causal attribution or a meaningful whole-load gain. No claim that the 20-second physical-device issue is fixed. Next S8c should expose a compact copyable last-load report to the user and obtain actual connected-patch/device evidence, separating post-replacement rendering from managed finalization before further optimizations.

#### S8c owner-accessible diagnostic report

After a successful stopped JSON import or named open, the existing **More → Patches → Last load report** button reveals a selectable report. Refresh or copy it on demand, with a manual text-copy fallback if clipboard access is unavailable. It includes build identity, source operation, active canvas counts, managed stage milliseconds and completion elapsed time. The keyed canvas claims only its first matching load trace and records absolute elapsed time at entry to its first after-render callback and completion of its initial geometry/setup callback. These timestamps overlap managed finalization and are not additive or exact compositor paint/input readiness. A missing measurement remains "Not measured". No new polling, persistence, audio activity, browser telemetry session or patch data in the report. New loads and new workspaces clear stale reports; a failed import does not expose a successful report for the failed attempt. Subsequent nested navigation cannot overwrite claimed timings. The quick published smoke checks the report after its existing import and one saved-open operation. Physical device and connected composition timings remain S8d; do not infer them from hosted synthetic fixtures.
