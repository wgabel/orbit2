# Runtime modulation

O3-10c.1 introduces the first real modulation connection. PR #317 merged with both applicable CI workflows successful; physical native playback remains unverified.

An oscillator exposes one optional audio-rate input, frequency_in, accepting any existing audio_out signal. The frequency parameter is the base in Hz; frequency_depth is a nonnegative peak deviation in Hz (default 100, range 0–20000). Effective frequency per sample is base + depth × bipolar input, limited to 0–20000 Hz and strictly below Nyquist. Input is clamped to [-1,1]; nonfinite input is treated as zero. The current sample advances the phase for the next sample. No through-zero FM, multiple modulation inputs, per-edge amount, feedback or control-rate decimation in this slice. High-rate FM can still produce aliased sidebands. Disconnected depth has no effect; base and depth edits and scheduled events never reset phase or mutate the document at runtime.

Example patch (render using the existing CLI):

```json
{
  "schema_version": 1,
  "nodes": [
    {"id":"mod","kind":"oscillator","parameters":{"frequency":110}},
    {"id":"carrier","kind":"oscillator","parameters":{"frequency":440,"frequency_depth":220}},
    {"id":"gain","kind":"gain","parameters":{"gain":0.2}},
    {"id":"out","kind":"output"}
  ],
  "connections": [
    {"from":{"node":"mod","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"}},
    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"gain","port":"audio_in"}},
    {"from":{"node":"gain","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
  ]
}
```

Preparation resolves the dependency, includes modulation-only sources in reachability and scratch lifetime planning, and excludes modulated oscillators and shared producers from isolated chain fusion. Unconnected oscillators retain their original render kernels. Separate floating and fixed-point modulation kernels use the selected sine algorithm and preallocated blocks; no allocations, locks or string lookups during rendering. The existing one-input-per-node and acyclic scheduling constraints still apply. The test compares analytically expected samples and split versus whole block output across all sine algorithms; the existing scheduled playback allocation test exercises a modulated oscillator. Performance and hardware headroom are not measured yet.

Follow-up: generalize input dependency planning for multiple inputs, typed modulation targets and connection amounts, then control-rate processing and measured performance. Do not copy graph state into the UI or mutate document parameters with effective values.

## Multi-input scheduling and gain modulation (O3-10c.2a)

PR #318 passed all four applicable PR workflows. Gain now accepts an additional optional audio-rate gain_in port alongside audio_in. The gain parameter is the linear base; gain_depth is a nonnegative peak deviation (default 1, range 0–4). Effective gain is clamp(base + depth × bipolar input, 0, 4), using the same normalized-signal and nonfinite-input rules as frequency. The audio signal is multiplied by effective gain per sample. A disconnected modulation input uses the ordinary optimized gain kernel; changing disconnected depth has no audible effect. Missing audio input produces silence. The base and depth are independently editable without rebuilding, and scheduled gain events retain their existing semantics.

Preparation now uses an iterative port-aware postorder traversal of the validated acyclic graph, in output and catalog-port order. Shared upstream nodes are prepared once, and every input port counts as a reader for buffer lifetime and fusion eligibility. The same producer may feed both gain ports, with one live source buffer and a distinct destination. No buffer allocations or new graph traversal in the callback. Unmodulated chain fusion remains unchanged. Tests check distinct/shared producers, exact block partition equivalence, analytical amplitude, depth updates and silence without audio input. The scheduled allocation test now exercises both frequency and gain modulation, including a shared producer. Per-port single-source cardinality, node-local depth and lack of control-rate processing remain limitations. Physical and performance measurements are still pending.

## Per-connection amounts and multiple sources (O3-10c.2b)

PR #319 passed all four applicable PR workflows. The graph catalog identifies modulation ports explicitly. Ordinary audio ports still accept one source and require unity amount; modulation ports accept multiple distinct edges with signed finite normalized amount in [-1,1], default 1. A connection is identified by its endpoint pair, not its amount. Duplicate edges and cycles remain invalid. SetConnectionAmount edits use endpoint identity and transactional validation; disconnect ignores the amount. Existing node depth remains an overall range in Hz or linear gain. Effective value = clamp(base + depth × sum(amount_i × clamp(signal_i, -1, 1)), 0, maximum). Nonfinite source samples contribute zero, and only the final effective parameter is limited. Sources are summed in document order; amounts of zero are skipped, not disconnected. Negative amounts invert the contribution. No through-zero FM. 

The shared engine resolves modulation edges to copyable ModulationTarget addresses and accepts set_modulation_amount between blocks without graph rebuild, phase reset or heap operations. The document edit and audio-owner API are separate; cross-thread amount delivery and scheduled amount events are not yet integrated. One reusable f64 scratch block is allocated only when modulation is present; it accumulates each source in turn and is reused across frequency and gain kernels. Scratch lifetime planning counts all sources, including shared audio and modulation dependencies. The regular unmodulated kernels and fusion remain untouched. Tests check exact summed/cancelled FM output, amount changes, validation, disconnect identity and allocation behavior. Control-rate processing and modulation performance remain next; no physical device measurements yet.

## Typed control-rate LFO (O3-10c.3a)

PR #320 passed all five applicable workflows. New lfo node: sine control_out, frequency in Hz (default 1, range 0–20). Control outputs can feed modulation ports but not ordinary audio inputs. Existing audio outputs retain exact audio-rate behavior; mixed control and audio sources use the same weighted sum. The LFO has a fixed 32-sample control interval (1500 updates/s at 48 kHz), evaluates one sine per interval and linearly interpolates output samples. Its fixed-point phase clock and ramp state persist across arbitrary render blocks, pause/resume and scheduled parameter edits. A frequency edit begins a new ramp from the current interpolated value while preserving phase; zero frequency holds phase and settles over one interval. No additional heap operations during rendering. Frequency must be below half the control update rate. The LFO uses full-size existing shared sample buffers and modulation mixing still runs per sample; reducing generator evaluations is not a measured end-to-end speedup. Ordinary oscillators are never automatically decimated. Tests cover interpolation error, block partition invariance, frequency changes, typed routing, mixed sources and the existing allocation test. The next slice will compare control/audio rate cost and quality under representative workloads before changing any defaults. Cross-thread edits and physical performance remain open.
