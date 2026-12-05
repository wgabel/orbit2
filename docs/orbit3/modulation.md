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
