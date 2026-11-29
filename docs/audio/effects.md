# Audio processors and effects

[Architecture overview](../architecture/overview.md) · [Roadmap](../roadmap/overview.md)

Related: [dsp engine](dsp-engine.md) · [parameters and modulation](../core/parameters-and-modulation.md) · [visualizations](../editor/visualizations.md).

### Audio processors and effects

#### Resonant filter implementation (Phase 6.7 — implemented)

`FilterProcessor` is a mono processor with a structural mode choice and two continuously modulatable parameters, cutoff in Hz and resonance Q. `FilterFaustEmitter` selects a response from one topology-preserving state-variable filter. `FaustStateVariableFilter` calculates trapezoidal integrator updates with audio-rate coefficients derived from cutoff and Q; two delayed feedback states remain internal to DSP, not editable graph cycles. The cutoff is limited to 0.45 times the actual sample rate and Q is constrained to 0.5–8. Mode changes preserve model identities and crossfade replacement DSP; base cutoff/Q changes preserve runtime state. Output bounds are deliberately unknown given resonance and time variation.

~~~mermaid
flowchart TD
    A[Audio input] --> F[Two-state filter]
    C[Cutoff and Q signals] --> F
    F --> S[Selected response]
    S --> O[Audio output]
~~~

<a id="parametric-eq-phase-612"></a>

#### Parametric EQ (Phase 6.12 — implemented)

`ParametricEqProcessor` is a mono single-band bell equalizer. It registers through the ordinary node and Faust emitter catalogs; generic parameter UI, modulation, persistence, history and nested graph compilation apply without special cases. Frequency (20–20,000 Hz), gain (−18 to +18 dB) and Q (0.2–10) are all continuous additive modulation targets in Hz, dB and ratio respectively. Defaults are 1 kHz, 0 dB and Q 1. The emitter bounds frequency at 0.45 times the actual sample rate.

The filter and EQ share `FaustStateVariableFilter.EmitCore`, which implements a two-state trapezoidal integrator. With `A = 10^(gain/40)` and damping `k = 1/(Q*A)`, the bell response is `x + k*(A*A-1)*band`. This gives unity at zero gain, reciprocal static boost/cut and audio-rate coefficient updates without resetting DSP state. Output range remains unknown for time-varying EQ; use gain stages for headroom. Offline tests measure gain and width at 44.1/48 kHz and stress all modulation inputs.

<a id="multiband-eq-phase-6121"></a>

#### Multiband EQ (Phase 6.12.1 — staged delivery)

A separate mono leaf processor, not a composite. Keep exactly eight stable band slots; all initially disabled. Each slot has a normalized enable control (the intended point editor writes 0 or 1), frequency 20–20,000 Hz, gain −18 to +18 dB and Q 0.2–10. Frequency, gain and Q reuse the existing bell EQ parameter metadata and each has a stable modulation input. Disable multiplies the effective gain after modulation by a smoothed enable value; a settled disabled bell has unity response even when gain is modulated. All eight filter states are allocated; no claim of zero idle CPU cost. The compiler emits a serial cascade of the existing state-variable bell core, without internal graph nodes. Band changes are live parameter changes, not topology changes; patch persistence and presets use normal stable parameter keys.

S1 is merged and CI verified ([PR #229](https://github.com/wgabel/orbit2/pull/229)). S2a ([PR #230](https://github.com/wgabel/orbit2/pull/230), merged; CI verified) introduces a configured cumulative response based on the same stationary transfer function, standard logarithmic 20 Hz–20 kHz axis (bounded by Nyquist), linear ±18 dB axis, up to eight selectable points, direct frequency/gain drag, numeric and Q controls, add/remove buttons, and atomic graph commands. S2b ([PR #231](https://github.com/wgabel/orbit2/pull/231)) updates existing points and their combined response during a drag, through the ordinary live parameter controls without changing DSP topology. One guarded command updates both axes; history groups accepted changes into a single gesture. The browser coalesces moves to the newest pending position with one interop call in flight and flushes the release position. Adding a new point remains a single release-time edit. Escape, pointer cancellation and pinch restore the initial frequency and gain of a still-pending drag without affecting redo. All points remain stable slots. The plot is only mounted when expanded, uses no capture lease, and clips combined response outside the labelled dB range. Macro-owned parameters conservatively block direct point editing; individual parameter editors retain existing ownership behavior. S2b is merged and required CI passed. S3a ([PR #232](https://github.com/wgabel/orbit2/pull/232), merged; required CI passed) introduces six structural filter choices per band: bell, low shelf, high shelf, low cut (high-pass), high cut (low-pass), notch. Bell DSP is unchanged. Shelves use the same TPT filter states with weighted high/band/low outputs, with gain-dependent prewarped integrator scaling (divide by sqrt(A) for low shelf, multiply for high shelf; A = 10^(gain/40)), reaching the requested gain at the affected endpoint and half that gain in dB at the center. Equal and opposite shelf gains at the same frequency and Q are reciprocal. Cut and notch modes use a smoothed dry/wet blend for enabling; their plot handles sit on 0 dB and move horizontally, and gain is retained but inactive. Its modulation port remains visible and dormant, preserving existing wires. Frequency and Q remain live; shelf/bell gain remains live. Changing type is a structural compilation/crossfade, not a live modulation target. Removed slots retain their type when reused. All eight filter slots are preserved; legacy complete bell-only patches and presets migrate by adding default Bell selectors while retaining prior parameter/port identities. S3a includes analytical response tests and migration tests; S3b ([PR #233](https://github.com/wgabel/orbit2/pull/233), in review) adds real compiled Faust/WASM verification using one native graph with all eight slots and all six types. Individual positive/negative gain cases and the full cascade are compared against stationary transfer magnitudes at 100, 1,000 and 8,000 Hz at 44.1/48 kHz. Live modulation and enable/disable are exercised in the same factory; the full browser scenario also checks live dragging, cancellation and mode selection. Results remain pending CI; mathematical predictions are not measured evidence. S4 adds optional spectrum through existing capture infrastructure, clearly distinguishing dBFS spectrum from relative response gain.

See [delivery status](../roadmap/foundation.md#multiband-eq-delivery-6121) and [existing processor response](../editor/visualizations.md).

<a id="feedback-delay-phase-613"></a>

#### Feedback delay (Phase 6.13 — implemented)

`DelayProcessor` is a mono processor with one audio input/output, free delay time (0.01–2 s), feedback (0–0.9) and wet mix (0–1). The continuous parameters use the shared modulation system. Timing mode is structural; synchronized mode activates the shared musical-division definition and deactivates free-delay time and its incoming wires without deleting them. Musical divisions and their Faust beat conversion are shared with the oscillator. Delay time is `60 * beats / BPM` in synchronized mode, with smoothed transitions; the transport's phase-reset semantics do not reset an echo buffer.

The emitter uses one bounded `de.fdelay` buffer, linear fractional-sample interpolation and internal sample-delayed feedback; the additional `mem` aligns the first echo and subsequent repeat spacing with the requested time. Maximum allocation is mode-specific for up to 192 kHz (2 s free or 12 s synchronized at 20 BPM). The dry/wet mix is linear. Feedback is capped below unity, but returned output bounds remain unknown for arbitrary modulated inputs. Changing delay time can pitch-shift existing echoes; structural replacements crossfade and may lose the previous echo tail. Do not model internal feedback as an editable graph cycle.

Transport-aware DSP requests distinguish beat phase and absolute BPM. `FaustNodeContext.TransportTempo` requests one reserved host control `orbit_tempo`, excluded from editable parameter manifests. Existing beat consumers still use a single audio-rate input. `TransportSignalSource` initializes the BPM control from its current anchor and updates active and retiring DSP nodes on tempo changes, without deriving tempo from a quantized wrapped phase or requiring a phase worklet for tempo-only graphs. Unregister controls on voice disposal. Offline waveform tests verify timing and feedback at 44.1/48 kHz; live host control tests verify current tempo and subsequent edits.

<a id="algorithmic-reverb-phase-614"></a>

#### Algorithmic reverb (Phase 6.14 — implemented)

`ReverbProcessor` is mono with continuous decay (RT60, 0.1–12 s), damping (0–1) and wet mix (0–1) controls. `ReverbFaustEmitter` reuses the standard parameter/modulation context and delegates to `FaustSchroederReverb`. Eight parallel feedback combs with distinct 25–37 ms delay lengths and four serial Schroeder all-pass diffusers form the late reverberation. Delay lengths are fixed in seconds, converted at the actual sample rate, and bounded by compile-time allocations sized up to 192 kHz. Each comb uses feedback `10^(-3 * delaySeconds / decay)` and a one-pole damping filter whose cutoff moves logarithmically from 20 kHz toward 500 Hz. Coefficients remain bounded below unity even under audio-rate modulation. RT60 is an approximate low-frequency decay target, not an exact broadband measurement. Wet summing has attenuation for headroom, not clipping or adaptive normalization. Output range remains unknown for arbitrary input and time-varying parameters.

Base edits and modulation retain the active delay state; dry/wet mix is linear (zero wet hides the tail but does not stop its computation). Stop and structural graph swaps use existing envelope/crossfade behavior and do not promise preservation of long reverb tails. This first implementation uses fixed geometry and mono routing; room size, stereo and alternative algorithms are later extensions. Offline tests use noise bursts to measure tail energy, decay, damping and dry bypass, with extreme modulation at 44.1/48 kHz.

<a id="chorus-phase-615"></a>

#### Chorus (Phase 6.15 — implemented)

`ChorusProcessor` is a mono effect with rate (0.05–5 Hz), depth (0–10 ms), base delay (5–40 ms) and wet mix (0–1), all audio-rate modulatable. Milliseconds are a new shared parameter unit; append it to the unit enum and render it through the common unit formatter. Defaults are 0.6 Hz, 3 ms, 15 ms and 0.5. `ChorusFaustEmitter` uses an integrated free-running phase and two sine-modulated fractional delay taps separated by one-third of a cycle. The time excursion is limited to `min(depth, baseDelay - 1 ms)`; taps use actual sample rate and fixed buffers bounded to 50 ms at 192 kHz. Linear interpolation and equal averaging form the wet signal, which is blended linearly with dry input. No feedback, new audio clock, structural constants or special UI are required.

The conservative signal range is the input range expanded to include zero (initially empty delay buffers). All combinations are convex weighted sums, so no extra gain occurs. Base edits retain the phase and delay states; high-speed modulation may deliberately pitch-shift the wet signal. Stereo widening, alternate voice counts and tempo-locked chorus are future extensions. Offline tests verify dry amplitude, fixed fractional delay at zero depth, sideband spacing controlled by rate, and bounded output under extreme modulation at 44.1/48 kHz.

**Rotary speaker (planned 7.2.7e):** [existing-node approximation and future processor design](../instruments/realistic-instrument-emulation.md#32-rotary-speaker-approximation--hands-on-existing-node-patch) demonstrates two filter/gain/variable-delay branches, separate LFOs, slow/fast rotor rates and cable amounts. A proper reusable effect needs a phase-compatible crossover, continuous rotor speeds/inertia and cabinet coloration; stereo follows 7.5.

**Planned Phase 7.5:** [Stereo audio, panning and unison](stereo-panning-and-unison.md) adds a modulatable equal-power Pan processor, stereo mixer and incrementally channel-aware effects (separate filter state, intentional crossfeed, stereo delay/chorus/reverb). Existing mono effects are not stereo-capable merely because a stereo master is introduced. Use the Phase 7.3 benchmark baseline to evaluate added channel costs.

#### Distortion (Phase 7.6.6-S1 — in review, [PR #122](https://github.com/wgabel/orbit2/pull/122))

The first mono Distortion processor uses the existing audio-effect bypass, graph registry and shared parameter UI. Drive is a linear multiplier (1–16, default 2), Wet mix is 0–1 (default 0.5), and Wet output gain is 0–1 (default 1). All are continuous modulation targets with shared base-control smoothing. The symmetric soft clip is `driven / (1 + abs(driven))` where `driven = input * drive`. Its wet output is bounded to ±1 before trim; the dry path retains input peaks and zero mix is transparent. This is not a limiter, automatic loudness compensation or alias-free processing. It adds odd harmonics and has zero output for zero input. The user controls wet gain to compare at similar levels. No new DSP clock, custom UI or persistent mode is required.

Example: Oscillator Audio → Distortion Audio → Master; begin with a quiet oscillator, raise Drive and adjust Wet mix/Output gain. Route a slow modulation signal to Drive for movement. Use existing filters before/after the effect for tone. Other curves, integrated tone, oversampling, detector dynamics and stereo follow the [7.6.6 roadmap](../roadmap/advanced.md#phase-76--instrument-and-sound-design--repeatable-audition). Five initial factory presets in Saturation and Drive groups provide editable starting points, not listener-approved sounds. The first CI run failed the existing preset-catalog coverage test because the node had no factory configurations; the follow-up supplies them without weakening validation. Native/browser verification is pending.
