# Incremental AI composition and audio analysis

[Music creation](README.md) · [Production workflow](production-workflow.md) · [Acceptance gates](musical-composition-validation.md) · [Agent Kit](../core/agent-kit.md) · [Phase 7.8](../roadmap/advanced.md#phase-78--incremental-composition-and-analysis-planned)

## Purpose and evidence

Owner-approved direction: generate and evaluate music in bounded, meaningful increments rather than build an entire complex graph before looking for problems. This is a proposed methodology and tooling plan, not experimentally established quality improvement. Apply the workflow now with available evidence; automated analyzers and native headless execution remain planned. Preserve the existing musical acceptance gates and the patch-only Agent Kit contract.

Incremental work reduces the search space, keeps successful material reusable and makes faults easier to localize. It can also optimize sounds for solo listening at the expense of the mix, prematurely lock artistic decisions, or waste more compute and agent context than whole-piece generation. Treat each component as a provisional decision, not an irrevocable approval. Musical relationships and an early representative combined passage matter more than making every instrument individually impressive. Do not prescribe a universal order of instruments, target spectral shape, harmony, or number of layers across genres.

## Staged generation workflow

1. **Discovery and non-generative planning.** Read routed music/genre/production guidance, listener-rated foundations and version-matched native catalog; check intended role, duration, form, energy trajectory, constraints and acceptance criteria. Plan motifs, harmonic/rhythmic material, role-by-section matrix and register/space allocation before constructing patches. Identify missing native capabilities. Choose a bounded iteration budget and representative audition fragments before generation.
2. **Individual voices and layers.** Generate a small native patch or a named subgraph with a realistic role-specific driver. Validate structure and inspect the musical event data first. When native samples exist, measure the relevant features and compare with the intended role and evidence-labeled references. For example, a kick can be examined for attack, pitch trajectory, body and decay, a drone for long-term modulation and spectral evolution. Do not add a layer solely to increase spectral richness. Keep a reproducible snapshot and rationale when the component satisfies its available checks; record unavailable evidence explicitly.
3. **Early contextual integration.** Combine the central musical relationships (kick and bass, lead and accompaniment, interacting drones, etc.) in a representative passage before finishing every sound. Check timing, articulation, register, masking, relative levels, harmonic/rhythmic interplay, and whether the intended focal role survives. Shared processing can change the result; solo output is not proof of in-context contribution. Revise earlier choices when necessary.
4. **Sections and transitions.** Develop and validate sections with explicit roles, evolving material, contrast, intentional gaps and transitions. Preserve independently successful phrases and sound choices; use incremental edits rather than regenerate the entire patch for an isolated fault. Do not reset oscillator/modulator phase, delay/reverb tails, transport or random state when a section is intended to represent continuous playback.
5. **Whole-piece integration.** Combine sections into the native deliverable. Recheck graph, score, section roles, transitions, ending and duration; where samples are available evaluate whole-mix headroom, dynamics, balance, and long-duration behavior. Listen or obtain listener feedback separately; objective metrics do not establish musical quality. Follow the mandatory whole-piece gates.
6. **Targeted iteration and stop.** Record the concrete problem, likely source, bounded change, and before/after evidence under equivalent conditions. Recheck changed components and dependent groups/sections, then the combined piece. Keep the prior accepted candidate if evidence does not justify the change. Stop at the agreed budget or acceptance criteria; disclose unresolved findings rather than chasing arbitrary metric targets.

### Progressive acceptance and evidence

Track a component's stable graph/role identity, snapshot or hash, test fixture, expected behavior, evidence type, observations, dependencies, revision, and next action. Use Draft, individually checked, contextually checked, whole-piece checked, or needs revision. Each state must separately identify structural, acoustic and musical/listener evidence as pass, fail, partial, unavailable or not applicable. A patch-only structural check can never implicitly pass acoustic or listener gates. Invalidate affected checks when parameters, routing, score, shared effects, runtime revision or neighboring layers materially change; preserve unaffected evidence. Mark user-confirmed preferences separately from agent hypotheses.

Use proportional checks: single kicks often need 0.5–2 s, percussion patterns 4–8 s, bass/melodic phrases 8–16 s, evolving drones 20–60 s, groups 15–30 s, sections their complete span, and the final piece its intended duration. These are starting heuristics, not limits. Include enough warm-up, transport history and decay tails; use longer windows for slow modulation or feedback. When history cannot be reproduced, label a fragment a standalone audition rather than an exact excerpt of the whole composition. Choose metric resolution and analysis duration by the question, not every possible analyzer for every sound.

## Analysis without and with audio

### Structural analysis (no DSP required)

The existing patch-only kit is intentionally independent of browser, Faust compilation, audio rendering and editor runtime. An optional structural analyzer can consume native JSON and generated catalog metadata to expose score/sequence event counts and timing, rests, duration and articulation variation, repeated patterns, pitch/register and harmonic relationships, role activity by section, routing/reachability, parameter/envelope configuration and modulation relationships. Account for native timing semantics, conditional ports, nested graph ownership and unsupported behavior. Static data cannot determine actual audibility, effective time-dependent pitch, sound quality or processed waveform; label unknowns and separate musical advisories from native validation failures. Prefer deterministic, compact machine-readable results with source graph paths, time/section scope, units and limitations. Avoid genre-specific universal thresholds and duplicate validators.

### Acoustic analysis (actual samples required)

Without DSP execution or a real captured/recorded audio input there is no spectrogram, waveform, true loudness or phase measurement of a generated patch. A predicted plot from parameter values is not evidence. Audio file analysis may be implemented and calibrated independently; for agent-created patches, native playback capture or a separately optional headless native DSP executor is required. Executing native DSP into numeric buffers is technically rendering even if no browser, speaker, MP3 or persistent WAV is involved.

Existing [signal observation](../audio/signal-observation.md) documents passive native taps, bounded FFT and offline Faust/WASM probes. Audit actual source, dependencies, scheduling, supported node types, compile/runtime identity, deterministic seeds, state continuity, sample rates and effect tails before promising arbitrary patch execution. Prove native parity on controlled fixtures and measure compute/memory/startup cost. Do not reimplement a competing synthesizer in Python, make rendering a Phase 7.7 release dependency, or claim that test probes already constitute a general renderer. If parity or cost is unacceptable, stop the executor effort and support captured samples or structural-only workflows instead. Prefer bounded in-memory samples and optional export, not mandatory audio files or UI.

| Tool | Useful for | Limits |
| --- | --- | --- |
| Waveform, sample peak, RMS, crest factor | Clipping, envelope, attack/decay, level trends | Not perceived loudness or guaranteed true peak |
| FFT and band energy | Tonal balance, narrow resonances, harmonic/body content | Time averaging can conceal attacks; overlaps suggest but do not prove masking |
| Spectrogram (STFT) | Time-frequency structure, transients, pitch sweep, harmonic evolution, noise and texture | Window/hop trade-off; no intrinsic quality or preference score |
| Onset/pitch/chroma analysis | Rhythmic variation and tonal evidence on suitable material | Polyphony, noise, percussion, pitch bends and unpitched drones limit confidence |
| Calibrated loudness/true peak | Mix and delivery comparison | Requires appropriate standard and comparable durations |
| Vectorscope, correlation, mid/side energy | Actual L/R balance, stereo spread, mono compatibility | Requires synchronized genuine stereo channels; not meaningful for the documented current mono master |

For example, a short kick audition may show a weak broadband attack or excessively long sub decay relative to the intended groove. A targeted edit to a native layer, envelope or routing may help, but added noise or harmonic energy is not inherently better. A drone may require substantially longer windows to establish evolution. A combined section with several individually rich voices may mask the lead; analyze role-specific taps and the actual mix, not just independent solo patches. Nonlinear shared buses mean stem summation or muting is not necessarily equivalent to the original output. Distinguish pre/post processing and document tap position; preserve the audible graph and never mix observation channels into output.

## Agent-facing evidence and experimental guardrails

Prefer numerical summaries and targeted plots to large raw arrays and indiscriminate images. Reports should include native build/catalog/patch identity, analysis source and evidence type, sample rate/channel layout if applicable, time ranges, signal/graph addresses, calibration/window settings, metrics with units, confidence/availability, and actionable observations clearly separated from measurements. Save candidate differences and accepted checkpoints; reuse only unchanged compatible evidence. No automatic changes purely to maximize a metric. Human/listener evaluation remains separate.

Use existing listener-rated reference patches where actual evidence exists; obtain consent/provenance for audio assets and never invent ratings or measured signatures. Compare similar intended roles under matched conditions. Treat reference profiles as examples, not mandatory spectral templates.

Evaluate the staged approach empirically: compare whole-piece baseline versus incremental structural checks first, then optionally the same workflow with acoustic fragments. Use matching briefs, native capabilities and comparable agent/compute budgets; use blind or randomized listener comparisons where practical, log failure categories, patch validity, time, token use, execution cost, iterations and listener preferences. Distinguish technical improvement from musical creativity. No numeric quality gain is currently demonstrated. Proceed to more expensive tooling only if incremental evidence shows value. Vectorscope/stereo analysis is a later dependency on actual stereo routing (Phase 7.5); no need to delay mono analysis.

## S1 first controlled workflow trial — protocol

This is the initial bounded trial, not a result or a substitute for the whole-piece gates. Use the same version-pinned Agent Kit and a fresh context for each arm. The first brief is deliberately small enough for the native 64-slot sequencer and uses the existing pluck/marimba example only as routing documentation, not as the musical material.

**Shared brief:** original 20-second, eight-bar, 96 BPM electronic chamber miniature in A minor, on an eighth-note grid. A recognizable foreground motif, independent lower answer and a third complementary rhythmic/tonal role; warm shaped timbres, clear pulse, restrained dynamics and intentional silence. Bars 1–2 establish the idea, 3–4 answer it, 5–6 develop or contrast it, 7–8 resolve it. A native loop is acceptable: stop after its first cycle for the trial; do not claim a programmed finite transport stop. Use the same supported node inventory, maximum three musical roles, and the same resource budget. No prescribed exact notes, timbres or number of layers per voice. Neither arm sees the other arm's patch or decisions.

| Arm | Procedure |
| --- | --- |
| A — whole-graph baseline | Plan the score and roles; construct the entire graph and score before first component-level diagnostic review. Run native/structural checks and allow up to two targeted revisions. |
| B — incremental | Plan the same brief; save and validate individual role checkpoints, combine the central relationship early, then develop the remaining sections and final graph. Allow up to two targeted revisions after final integration. Reopen earlier checkpoints when contextual evidence warrants it. |

For both arms use equal model/tool access, at most six generation or revision passes, and record actual elapsed time, token use if exposed, validation calls, invalid attempts and changes. Planning and validation consume the same overall budget; record missing counters as unavailable rather than estimate them. A single paired run is exploratory and cannot establish general superiority. If independent agent sessions are unavailable, label a sequential same-agent run as a pilot with possible carry-over, not a controlled comparison.

**Deliverables and checks:** two original native patch JSON files plus generation scripts; matching build/catalog hashes; concise score and role-by-section audit; offline validation and actual native import results for each candidate; B's individual and early integrated checkpoints with dependency/invalidations; actual resource observations. Inspect intended note events, rests, phrase differences, timing, velocity/gate or trigger routing and master reachability. Verify score length and role activity against the native sequencer semantics (64 eighth-note slots at 96 BPM). Keep reference pitches and playback state explicit. Do not equate event counts, initial gain trims or graph reachability with actual audibility.

**Listening comparison:** assign neutral labels, randomize presentation order independently of creation order, use the same playback build and comparable listening level without clipping, and evaluate a complete first cycle including the resolution. Ask for preference plus specific reasons: motif/development, independent voice interaction, sound character, balance and unwanted gaps or repetition. Record ties and faults; keep native import, structural, acoustic and listener outcomes separate. If native audio or listener access is absent, mark it unavailable and retain the patches for later audition; do not award an acoustic/listener pass.

**S2 handoff:** for every observed problem record the actual patch/graph/role/time scope, evidence, whether it was detected before or after integration, and the smallest report that would have exposed it. Prioritize recurring expensive manual checks rather than inventing a broad analyzer or universal music-quality score. Do not start a renderer based on this protocol alone.

### S1 pilot findings and corrected execution boundary

The protocol merged in [PR #252](https://github.com/wgabel/orbit2/pull/252). A same-agent pilot produced two original 20-second scores with the same three-role pluck/marimba palette, plus three solo checkpoints and an early duet. Both full patches and all four checkpoints passed offline validation and native import in the historical [pilot run](https://github.com/wgabel/orbit2/actions/runs/46504435605) against native build 1038, commit `834ecde91af3c1e864f7929d82851679209f494d`. The two candidates and the version-matched kit were retrieved, the kit checksum verified, and both scores and checkpoint graphs regenerated successfully using Python alone outside the repository. The regenerated candidates passed offline validation and score readback; native import was verified on the original candidates, not on the regenerated IDs. No acoustic measurements or blind, candidate-specific preference comparison are available. The same agent authored both scores before scripted construction, so this is a pilot of patch authoring and checkpoint mechanics, not independent evidence that incremental composition improves music. Script execution time is not creative-agent time.

**Correction:** the pilot initially used CI as a workaround for inaccessible kit downloads. This is not the supported consumer workflow. Generate musical patches, experiments, intermediate checkpoints and user-specific compositions in the agent's working environment using an extracted, version-matched kit; deliver actual JSON files directly to the requester. Do not commit individual creative generators or patches, trigger builds, add CI steps, or require deployment merely to compose music. Existing technical fixtures and teaching examples remain legitimate software verification. Repository changes are only for requested application, tooling, documentation or explicitly requested reference assets.

If the kit cannot be obtained through the deployed pointer or pinned release, retrieve an existing matching build artifact when available, or obtain the kit archive from the owner. Verify the archive and revision; never invent a catalog. Report a blocked download rather than move creative work into GitHub CI. The experiment-specific workflow step and generator were removed from the proposed changes before merge; the original patch files and local reproduction script were delivered separately to the owner.

### Owner listening feedback and analyzer handoff (November 30, 2026)

The owner reported that the first technical sketches played very basic melodies. In subsequent AI-generated material, the melody was acceptable and classical-leaning, but it dominated quieter, still-audible accompaniment. Individual instruments sounded like cheap MIDI piano; many clicks were audible. The owner suspected an Orbit 2 limitation, but the cause is unverified. These observations are qualitative listening evidence, not a blinded, level-matched A/B preference or a measured acoustic diagnosis. No exact candidate/graph/time mapping is established here; do not attribute every observation to both original trial patches.

| Observation | Smallest useful next check | Evidence boundary |
| --- | --- | --- |
| Basic melody | Per-role event/rest/tie timeline, register and phrase-level repetition; compare score with intended section changes. | Structural; cannot score creativity. |
| Foreground dominates | Inspect graph-qualified role paths, static gains, envelopes and shared mixer connections; later compare contextual pre/post-processing level windows. | Static trims are not measured loudness. |
| Cheap instrument character | Preserve acceptable score; compare role-specific sound recipes using a fixed driver, matched levels, articulation and isolated plus contextual audition. | Catalog and routing checks alone cannot prove timbre quality. |
| Clicks | Record reproduction device, native build, playback state and event timing; investigate actual samples and runtime diagnostics before changing DSP. | Cause unknown; do not assume envelope or engine fault. |
| Slow import before Play (~20 s) | Track separately under 7.3.9-S8 patch-loading work; [PR #256](https://github.com/wgabel/orbit2/pull/256) adds an on-demand timing report. | Not a musical or acoustic metric; do not attribute it to DSP playback. |

For the next S1 comparison, keep the same accepted melodic material when testing improved palette and mix. Change sound design and relative role balance in separately identifiable candidates; use the existing [instrument audition protocol](instrument-design-and-audition.md) and [mixing guidance](mixing-mastering-and-analysis.md). Save original and revised JSON locally, record explicit role-to-node and bar/time mappings, and solicit specific feedback on individual sound, contextual balance and clicks. Do not replace the music with a different score just to improve the palette. Keep the independent workflow comparison as a distinct experiment.

Status: local offline authoring verified; qualitative listener feedback recorded, controlled comparison and acoustic measurements pending. The structural report requirements above are a bounded S2 handoff, not proof that the analyzer improves musical quality or that S1 is complete.


## S2 structural analyzer contract

This is the first deliberately bounded implementation contract, based on the S1 qualitative findings above and the existing [Agent Kit](../core/agent-kit.md#s7a-note-sequencer-pattern-adapter), [native sequencer](../instruments/note-sequencer.md), [scheduler implementation](../../src/Orbit.Infrastructure/wwwroot/audio/Components/PitchPatternScheduler.js) and [scheduler regression tests](../../tests/audio/PitchPatternScheduler.test.mjs). It is not a renderer or a quality rating. The independent S1 comparison and acoustic measurements remain open; the low-cost read-only checks can proceed from the observed manual audit needs without asserting that incremental composition is superior. Further analyzer scope depends on evidence.

### Scope and consumer interface

Implement a standard-library-only read-only module in the existing Python Agent Kit. Accept a current-version validated patch, its matching catalog, and optional external analysis settings: explicit role assignments, named sections with half-open time ranges, and a bounded analysis window. Provide a structured Python report first; expose it through the existing JSON CLI rather than another service. Do not edit the native document, persist role annotations into its schema, compile Faust, simulate audio, install dependencies, or generate creative assets in CI. Use the existing validator and graph/catalog access instead of creating parallel definitions. Preserve the kit's no-rendering contract.

Initial supported timing is saved, static, looping Notes-mode Note Sequencers, from transport zero at saved constant tempo, with no live edits, seeks, runtime gate changes or keyboard intervention. Report pitch-only patterns as a distinct pitch configuration, not note attacks; live patterns and other time-varying sources are unsupported for event prediction. Root leaf graphs are the first full route-analysis target. Discover composite graph identities and configurations where the existing API supports them; mark unresolved boundary/macro routing partial until native parity is established. Do not infer cross-graph edges from coincident port IDs, or discard a valid patch merely because a particular analyzer cannot interpret it.

Default window is one initial cycle per supported sequencer; there is no inferred common song length or global loop period. Multi-role time slices require an explicit common bounded window. Permit a maximum of 10,000 expanded slot visits across all requested windows in v1, rejecting an oversized request with a clear diagnostic rather than silently truncating counts. Provide per-pattern summaries without expansion when possible. Time is measured in quarter-note beats or elapsed seconds from transport zero; conversion uses saved BPM. Meter/bar numbering is an optional user-supplied setting, never an inferred native time signature. Start and end are finite, start >= 0, end > start. Boundary events are assigned to the section containing their actual scheduled start; gate overlap is reported separately so held notes crossing a boundary are not counted as new onsets.

### Report shape and evidence

Use one report version independent of the patch schema. JSON keys use camelCase, numbers are finite, optional unavailable values are null, arrays are in deterministic order (graph/node IDs, time then slot, diagnostic code/address). Do not insert wall-clock timestamps or random IDs in the report. Record patch byte SHA-256 if raw bytes were supplied, otherwise a separately labeled canonical JSON SHA-256 (sorted keys, compact UTF-8, no nonfinite values), patch ID, schema version, matching catalog identity and native revision if available, analysis settings and actual coverage. A development catalog without a manifest cannot assert a pinned native revision. IDs in report addresses are the existing native graph/node/port/edge GUIDs, not display names. An explicit role assignment has a stable caller-supplied role ID, a label, and one or more graph-qualified sequencer or audio-source addresses; unassigned voices remain unassigned. Reject nonexistent addresses, duplicate role IDs and ambiguous ownership rather than guessing lead/bass from pitch.

The report has the following top-level members:

| Member | Required content |
| --- | --- |
| reportVersion | Integer 1. |
| source | Patch ID, patch schema, catalog format/identity, revision/build if known, hash kind/value; no fabricated identity. |
| assumptions | Saved BPM, origin, window(s), optional meter, role/section assignments, supported execution scenario. |
| validation | Existing validator result and original code/path/message; invalid input stops analysis. No duplicate graph validator. |
| coverage | Per-domain availability: score, timing, route, balance, acoustic, listener. Use status and reason. |
| sequences | Graph/node address, mode, native settings, active slot count, period in native unit plus converted time, slot data, bounded scheduled onset events and per-pattern summaries. |
| routes | Graph-qualified typed active-path evidence, inactive or zero-amount edges, static gains and unresolved boundaries. Distinguish configuration from effective DSP. |
| sections | Caller-defined range and role-specific event counts, time overlap, register and phrase metrics where supported. |
| advisories | Stable code, scope/address, evidence fields, explanation, optional suggested inspection. Separate from validation errors. |

Availability values are `available` (supported and computed), `partial` (some supported data; enumerate the missing subset), `unsupported` (recognized behavior outside v1), `unavailable` (required input/evidence absent), and `notApplicable` (e.g. note-gate duration for a pitch-only pattern). Null does not mean zero; a zero event count is valid only for a fully covered time range/source. A valid but unsupported composite is not equivalent to an invalid patch. Acoustic and listener coverage is always unavailable for a patch-only report. Do not award pass/fail to artistic or audible quality.

### Score and timing rules

Read active slots using the existing NoteStep semantics and catalog; do not analyze inactive retained slots as notes. Each active slot has 1-based slot number, kind (note, tie/hold, rest), raw stored MIDI if applicable, and stored overrides. Note events separately expose cycle ordinal (zero-based), 1-based slot, nominal grid time, scheduled start, planned gate end, stored MIDI, reference-relative pitch offset, effective programmed gate fraction, velocity, and signed offset; store inherited values and explicit zero velocity distinctly. A programmed note is still an onset even at zero velocity. Gate duration is a control duration, not acoustic duration. The pitch offset is clamped to +/-60 semitones relative to the reference; do not claim downstream sounding MIDI/frequency when tuning, glide, modulation, transposition or routing can change it.

For synchronized patterns, step length in beats is division times multiplier divided by four; for free patterns, use the saved seconds. Pattern period is step length times active slot count. For a populated Notes-mode slot with absolute ordinal n, onset is (n + offset) times step length, except a negative offset of the first onset at ordinal zero is clipped to zero; later wraps can anticipate the nominal cycle start. Rest and Tie boundaries remain on-grid; stored timing/velocity/gate overrides on them are not active. The first leading Tie does not create an onset or restore a previous cycle's gate at transport zero. Repeated notes retrigger. Use the onset gate override if nonzero, otherwise pattern-wide fraction. Consecutive ties, including across wrap, extend the nominal gate by full preceding step lengths; then apply the onset fraction to the final step. For shifted onsets, apply the effective offset (zero for clipped first onset) to the end as well; truncate at the next actual note onset or explicit Rest if earlier. Report ideal continuous-time boundaries, not exact AudioWorklet sample indices. Runtime tests own sample rounding and pulse/release ordering at coincident boundaries. Look ahead across the window boundary and retain earlier overlapping onsets; avoid clipping gate duration to the reporting window. A pattern with no populated slots must not produce an infinite tie scan. Use the native scheduler regressions as the timing parity reference rather than inventing articulation behavior.

For summaries report programmed note count, rest-slot and tie-slot counts (not duration of silence), repeated pitches, distinct stored pitches, min/max MIDI if nonempty, note-to-note intervals, and velocity/gate/timing ranges with inheritance resolved. For phrase repetition, compare exact ordered note/rest/tie slot tokens in equal-length caller-selected phrases (default no phrase segmentation unless supplied); report exact match pairs and their ranges. An optional interval/rhythm comparison must have its own clearly named metric and not replace exact matching. No inferred chord labels, melody-quality score, automatic thresholds for note density or prescriptive pitch range. Report role relationships in common requested sections without assuming a single sequencer equals an instrument.

### Routing and mix inspection

Use native graph-local endpoint keys, catalog signal types, activation metadata, saved connection amounts and graph ownership. Separate source-to-master Audio reachability from Pitch/Gate/Trigger/Velocity control connections. An active cable does not guarantee an effective signal. In particular, Note Sequencer Pitch-only mode leaves Gate/Trigger/Velocity port metadata active but its native Faust emitter multiplies their signals by zero. Report this as source signal suppression, separately from catalog activity; exclude suppressed edges from eligible articulation routes. Other unevaluated signals are not asserted to be nonzero. Preserve all possible branches, mark zero amounts and inactive ports, list explicit mixer input connection amounts and Gain base values with units; do not multiply arbitrary effect/modulation/macro values into a fake total loudness. If supported native mute/bypass semantics are not yet modeled, mark the affected route partial and report saved state rather than treating it as sound or silence. Stop at unsupported composite crossings and report the graph-qualified boundary. Detect missing route/control only where the relevant node/port contract is known; use contextual advisories such as `no-active-audio-path`, `missing-required-articulation-route`, `zero-static-trim`, `unresolved-composite-boundary`, `exact-phrase-repeat`, and `pitch-offset-clamped`. A pluck with only Pitch is not equivalent to a gated note voice; a continuous drone need not have an articulation input. Do not flag intentional silence or repetition as a validation error. Do not label a quieter trim, missing filter or basic oscillator as an acoustic defect. Measured level/timbre/clicks belong to later sample-based checks.

### Hand-audited fixture vectors for S3

The following JSON is a machine-readable **test specification**, not native patch JSON. Build equivalent native patches using the version-matched catalog and existing builder/validator, then compare the reported subset against these expected values. Inactive slots default to Hold, with inherited overrides; omitted event fields are not assertions. Slot indices are 1-based, cycle ordinal zero-based, all timing numbers are in the fixture's native unit. Use a numeric tolerance of 1e-8 for continuous-time values, not for discrete data. The first two vectors reproduce existing native scheduler regression cases (MIDI codes decoded by subtracting one); their times below are derived from those assertions, not a fresh runtime execution.

~~~json
{
  "fixtureVersion": 1,
  "timingCases": [
    {
      "id": "shifted-retrigger-zero-velocity",
      "bpm": 120,
      "unit": "beats",
      "stepLength": 1,
      "gateFraction": 0.5,
      "velocity": 0.8,
      "slots": [
        {"note": 45, "offset": 0.2, "velocity": 0.2},
        {"note": 45, "offset": -0.2, "velocity": 0},
        {"note": "rest", "offset": 0.45},
        {"note": 52, "offset": 0.1, "velocity": 0.8}
      ],
      "window": [0, 4],
      "expectedPeriod": 4,
      "expectedEvents": [
        {"slot": 1, "cycle": 0, "midi": 45, "start": 0.2, "end": 0.7, "velocity": 0.2},
        {"slot": 2, "cycle": 0, "midi": 45, "start": 0.8, "end": 1.3, "velocity": 0},
        {"slot": 4, "cycle": 0, "midi": 52, "start": 3.1, "end": 3.6, "velocity": 0.8}
      ],
      "expectedSummary": {"noteCount": 3, "restSlots": 1, "tieSlots": 0, "minMidi": 45, "maxMidi": 52}
    },
    {
      "id": "clipped-first-and-anticipated-wrap",
      "bpm": 120,
      "unit": "beats",
      "stepLength": 1,
      "gateFraction": 0.25,
      "slots": [
        {"note": 45, "offset": -0.4},
        {"note": "hold", "offset": 0.45},
        {"note": 52, "offset": -0.4},
        {"note": "rest"}
      ],
      "window": [0, 5],
      "expectedPeriod": 4,
      "expectedEvents": [
        {"slot": 1, "cycle": 0, "midi": 45, "start": 0, "end": 1.25},
        {"slot": 3, "cycle": 0, "midi": 52, "start": 1.6, "end": 1.85},
        {"slot": 1, "cycle": 1, "midi": 45, "start": 3.6, "end": 4.85}
      ]
    },
    {
      "id": "free-time-leading-hold-inheritance",
      "bpm": 90,
      "unit": "seconds",
      "stepLength": 0.5,
      "gateFraction": 0.75,
      "velocity": 0.6,
      "slots": [
        {"note": "hold", "velocity": 0.1},
        {"note": 60, "gateLength": 0.5},
        {"note": "hold"},
        {"note": "rest"}
      ],
      "window": [0, 2],
      "expectedPeriod": 2,
      "expectedEvents": [
        {"slot": 2, "cycle": 0, "midi": 60, "start": 0.5, "end": 1.25, "velocity": 0.6}
      ],
      "expectedSummary": {"noteCount": 1, "restSlots": 1, "tieSlots": 2, "minMidi": 60, "maxMidi": 60}
    },
    {
      "id": "pitch-only-no-note-prediction",
      "mode": "pitchOnly",
      "slots": [{"note": 60}, {"note": "hold"}, {"note": "rest"}],
      "expectedNoteTimingStatus": "notApplicable"
    },
    {
      "id": "live-pattern-no-schedule",
      "mode": "live",
      "slots": [{"note": 60}],
      "expectedNoteTimingStatus": "unsupported"
    }
  ],
  "graphCases": [
    {"id": "connected-voice", "description": "Notes-mode sequencer Pitch and Trigger to Physical Pluck, its audio via Mixer to Master", "expectedAudioPath": true, "expectedMissingArticulation": false},
    {"id": "missing-trigger", "description": "Same patch without Trigger cable", "expectedAudioPath": true, "expectedMissingArticulation": true},
    {"id": "suppressed-articulation", "description": "Same patch with sequencer in pitch-only mode; retained catalog-active Trigger cable with suppressed source signal", "expectedAudioPath": true, "expectedMissingArticulation": true},
    {"id": "zero-trim", "description": "Connected voice with zero incoming Mixer audio connection amount", "expectedZeroTrim": true, "expectedAcousticStatus": "unavailable"},
    {"id": "disconnected-voice", "description": "Valid patch with a disconnected pluck and separately connected master path", "expectedAudioPath": false},
    {"id": "unresolved-rack", "description": "Valid native composite with a path requiring unimplemented rack traversal", "expectedRouteStatus": "partial"},
    {"id": "invalid-endpoint", "description": "Native patch with nonexistent connection port ID", "expectedValidation": "invalid", "expectedAnalysis": "notRun"}
  ]
}
~~~

Additional acceptance cases: a 64-slot 96 BPM eighth-note pattern has a 32-beat/20-second cycle; two unequal loop periods do not imply a finite composition; ties crossing a section do not count as new attacks; a note scheduled before its nominal section belongs to the actual onset section; all-rest/all-hold patterns produce no onsets without hanging; out-of-range stored pitch relative to reference reports the clamped offset without inferring audio; inactive slots are excluded; equal-length repeated phrases are identified without musical judgment; explicit zero strength differs from inherited; mutated source bytes fail the matching hash; unsupported or oversized requests fail explicitly and never produce deceptively complete summaries. For routing use native fixture construction, not the symbolic descriptions as actual patches.

S3 acceptance: implement the bounded contract, run the focused Python tests and existing native compatibility/scheduler checks, compare supported timing to native regressions at both existing sample rates within their timing semantics, verify deterministic JSON and non-mutation of source, and demonstrate concise reports on an existing kit example. Retain the original S1 musical evaluation gate. Do not trigger a new CI pipeline solely to compose or analyze user music; these are technical test fixtures. Record any unsupported cases, runtime parity gaps and resource observations before expanding the analyzer.

## S4a native acoustic execution feasibility — source audit and bounded prototype contract

**Audited native revision:** `c6ba2259beaaddc1bf5905df7427b64923f43866` (S3c merge). **Decision:** the repository has a credible reusable native offline DSP path, but no verified arbitrary-patch offline executor. Do not start a production renderer, add a rendering dependency to the Python Agent Kit, or claim a speedup from test probes alone. Start with a separately invoked, developer-only bounded prototype once the remaining comparative evidence gate is satisfied. Retain the captured-audio-only fallback.

### Structural evidence before acoustic work

S3a–S3c merged in [#258](https://github.com/wgabel/orbit2/pull/258), [#259](https://github.com/wgabel/orbit2/pull/259) and [#260](https://github.com/wgabel/orbit2/pull/260). The corrected S3c [native CI run](https://github.com/wgabel/orbit2/actions/runs/46738050244) ran 61 Python tests successfully, including the existing two-voice teaching example, connected and disconnected paths, signed/zero coefficients, composite partial coverage, missing and suppressed articulation, and the difference between catalog inactivity and Pitch-only signal suppression. The same run passed native scheduled velocity/gate/trigger/pitch tests and shifted-action tests at 44.1/48 kHz, twelve-selector master-sample parity at both rates, nested rack tap parity and published playback verification. These are native technical checks, not a fresh matched comparison of every Python event with rendered samples. The independent S1 musical comparison and S3 structural-only comparative evaluation remain unfinished. The evidence supports a feasibility design, not approval of an expensive acoustic workflow or a claim that the music is better.

### What can actually be reused

| Native owner | Existing evidence and boundary |
| --- | --- |
| [Agent Kit exporter](../../tools/agent-kit/exporter/Program.cs) and [PatchDocumentSerializer](../../src/Orbit.Application/Persistence/PatchDocumentSerializer.cs) | Native saved document deserialize/restore with editor registry and layout validation; the exporter already accepts a file for validation. It does not emit a compiled arbitrary-patch DSP manifest. The exporter currently references Application/Presentation, not Audio. |
| [FaustGraphCompiler](../../src/Orbit.Audio/Compilation/FaustGraphCompiler.cs), [FaustGraphProgram](../../src/Orbit.Audio/Compilation/FaustGraphProgram.cs), [playback service](../../src/Orbit.Audio/Playback/FaustGraphPlaybackService.cs) | Native reachable graph flattening, source, ordered rhythmic lanes, control bindings, auxiliary tap manifest. Production first applies effective macro bases and enables audio-rate macro modulation; calling default Compile without those options can produce a different program. |
| [Audio Probe](../../tests/Orbit.Audio.Probe/Program.cs) and [DSP benchmark](../../scripts/benchmark-dsp.mjs) | Native C# generated test graphs compiled by pinned Faust WASM 0.19.0; Node offline processor renders numeric buffers at both rates, verifies finite output, exact master hashes and optional timing metrics. Current probe produces fixed fixtures, not arbitrary saved patches. Benchmark uses warmup and repeated short renders; its no-action input path is not a general sequenced composition executor. |
| [Native sequencer test](../../tests/compiler/NoteSequencerVelocity.test.mjs), [PitchPatternScheduler](../../src/Orbit.Infrastructure/wwwroot/audio/Components/PitchPatternScheduler.js), [action worklet](../../src/Orbit.Infrastructure/wwwroot/audio/Components/RhythmicActionProcessor.js) | Reusable native scheduler generates action words against a sample clock; tests feed them into the compiled processor and check sample-aligned outputs. Worklet queues and patterns share the ordered manifest, not guessed node order. |
| [Transport processor](../../src/Orbit.Infrastructure/wwwroot/audio/Components/TransportSignalProcessor.js), [TransportPhase](../../src/Orbit.Infrastructure/wwwroot/audio/Components/TransportPhase.js), [TransportSignalSource](../../src/Orbit.Infrastructure/wwwroot/audio/Components/TransportSignalSource.js) | Native 12-beat wrapped phase, reset pulse, whole/fractional absolute beat and seconds, reset generation; tempo-aware effects receive saved BPM via `orbit_tempo`. Offline timing must supply the same signals. |
| [Dynamic tap tests](../../tests/compiler/DynamicSignalTaps.test.mjs) and [SignalCapture](../../src/Orbit.Infrastructure/wwwroot/audio/Components/SignalCapture.js) | Existing tap selectors are graph-qualified and preserve master samples. Live capture exposes a bounded newest 8192-sample window (diagnostic copies 1024) with approximate context time; repeatedly reading it cannot establish a gap-free multi-minute recording. It is not a substitute for a contiguous offline sample stream. |
| [AudioOutput](../../src/Orbit.Infrastructure/wwwroot/audio/Components/AudioOutput.js), [AudioEnvelope](../../src/Orbit.Infrastructure/wwwroot/audio/Components/AudioEnvelope.js), playback service | Native DSP channel zero is **before** the Web Audio voice gain/attack/release. Playback requests currently use volume 0.5; default start attack is 20 ms and explicit stop release 40 ms. A pre-envelope master capture must not be presented as the exact audible browser output. |

### Minimal prototype (not implemented)

Keep this outside the published patch-only kit, with no service, hosted renderer, browser automation, music generation in CI or Python DSP imitation. Use a developer-only native export entry point in the existing Audio Probe project rather than adding an Audio dependency to the Agent Kit exporter; link the native importer as required. Accept one current saved patch and one bounded request, validate with the same serializer/registry as playback, and fail explicitly if unsupported. Export versioned source and a manifest from the *same* graph snapshot, including saved BPM, source/patch hashes, native commit/build provenance, ordered input layout and rhythmic lanes, initial controls (including macros/audition), required transport flags, and chosen graph-qualified tap IDs. Use `WithEffectiveMacroBaseValues()` and `enableMacroModulation: true`, matching the production compile path; do not silently substitute default compile flags or zero effective controls. Reuse the pinned existing Node/Faust distribution and native JS pattern/action/transport helpers. No new synthesis implementation.

First executable experiment should render from a fresh transport origin, with fixed saved BPM, unchanged graph, no live keyboard, live edits, seeks, replacement or external device input. A zero manual-action lane is appropriate only where there is no configured pattern/manual action; use the native queue/initial-action and scheduler semantics, or mark the source unsupported. Derive ordered transport phase/reset channels from the native compiler manifest; if the mapping is ambiguous, expose explicit native metadata or reject, not infer from channel count alone. Use absolute sample positions for the seven-channel scheduler clock (wrapped beat, reset pulse, whole/fraction beat, whole/fraction seconds, reset generation). Bind tempo separately whenever present and check every expected control resolves uniquely. In each render block, preserve a single DSP instance, scheduler and transport origin across all chunks; don't reset effects/phase or restart the note pattern between windows. Verify native vendor render semantics for non-multiple-of-block boundaries, input channel ordering and state retention before accepting arbitrary durations. Render contiguous from zero; a requested later section includes its real preceding context, not a cold restart at the section.

Initial experiment limits, chosen conservatively for review rather than measured platform limits: 44.1 or 48 kHz, 128-frame quantum where the offline API requires it, 1–20 seconds requested from origin, at most two outputs (master plus one proven reachable tap), chunk size at most 4096 frames, one render instance per request; no implicit preroll or tail. A 20-second two-channel Float32 output at 48 kHz requires 7.68 MB of retained sample payload alone (not total process memory); streaming summaries can reduce retained memory. Optional raw little-endian Float32 channel data plus versioned JSON provenance are sufficient for later analysis; no mandatory WAV/MP3. Record requested vs actual frame count, final block padding, sample rate, channel order, tap placement, state origin, tool/native identities, finite checks, hash, and explicit unavailable fields. Never route auxiliary channels to audible output. Treat arbitrary noise/random sources as deterministic only if the existing implementation proves seed and state behavior.

### Falsifiable acceptance and cost gate

- A saved sine fixture and a saved two-voice note fixture must restore natively and render through the same production graph compiler; compare the source, binding values, transport manifest and outputs to independent existing native reference fixtures. Check note, gate, trigger, velocity and shifted-onset timing at 44.1/48 kHz, including a non-120 BPM synchronized pattern and free-seconds pattern; compare actual sample boundaries rather than pretending the ideal Python report is exact.
- Exercise a tempo-aware effect, nested composite/macros and a delay/reverb tail with a documented origin. Match one uninterrupted render against successive bounded chunks, including a section whose first note started before it. Test no reset at chunk boundaries. Confirm master-only and observed program master sample parity and correct weighted/graph-qualified tap samples. An unavailable/disconnected tap or unsupported action source must fail explicitly.
- Compare pre-envelope native master with the same location in browser capture using matching state/tempo/rate; do not confuse voice fade, host gain or context time with DSP differences. Browser output parity is a separate claim requiring host-layer evidence.
- Run the existing short native benchmark or a focused equivalent for fixed test fixtures only. Record cold native restore/export, compiler startup/compilation, controls, scheduling, DSP render, sample copying/analysis, end-to-end wall time, process peak memory, sample bytes and environment. Measure cold/warm runs independently; report median and range, actual frames and throughput `audioSeconds / wallSeconds`, and clearly distinguish kernel throughput from total request throughput. No extrapolation of short fixture results to 60-minute pieces or user-device guarantees. Decide whether a more expensive test is justified from measured evidence, not from an arbitrary speed target.

The environment used for this source audit has Node v22.16.0 and Python 3.13.5, but no .NET SDK on PATH and GitHub hostname resolution failed. No new renderer was executed and no new latency/throughput measurements are available. The next implementation should be the smallest standalone saved-patch export/render probe plus native parity checks, **only after recording the remaining S1/S3 comparative evidence or an explicit owner decision to proceed without it**. If the necessary native tools cannot be made available to consumers, parity fails, or end-to-end costs are disproportionate, stop at structural analysis plus analysis of supplied/captured audio. The ordinary Agent Kit must remain usable without .NET, Node or Faust.

### S4b1 saved-patch master sample probe (merged; native CI passed)

Implementation: [PR #262](https://github.com/wgabel/orbit2/pull/262).

The owner's continuation after the S4a prototype proposal authorizes this bounded feasibility experiment; the independent musical comparison and broader acoustic adoption gate remain pending. The separate developer-only probe uses the native serializer and effective-macro compiler, exports exact patch/source SHA-256, native identity when available, initial controls and ordered lanes, then renders a fresh mono pre-envelope master through the pinned Node Faust WASM processor. No change to ordinary Agent Kit or interactive playback.

~~~sh
dotnet run --project tests/Orbit.Audio.Probe/Orbit.Audio.Probe.csproj --configuration Release -- --export-saved-patch input.orbit2.json manifest.json
ORBIT_FAUST_DIR=/path/to/node_modules/@grame/faustwasm node scripts/native-patch-render.mjs manifest.json new-output-dir 48000 2
~~~

Both the manifest and output directory must be new. Use only a locally generated native manifest. Output is `master.f32` (little-endian Float32 mono) and `report.json` with provenance, actual frames, padding, hash, and measured compile/render/encoding timings. First slice supports 1–20 seconds at 44.1/48 kHz, an 8 MiB saved patch file limit and bounded 128-aligned chunks (maximum 4096 frames). The state starts at transport zero with saved BPM; no implicit preroll or tail. Only zero native phase/reset audio inputs and looping Note Sequencer lanes are accepted; other manual/live sources and phase/reset inputs fail explicitly. Tempo controls, when present, are bound to saved BPM. The native scheduler consumes the seven-channel absolute clock and persists across chunks with a single DSP instance. Auxiliary taps, full input layout, effect tails and actual browser host-output parity belong to later slices. The raw sample capture is not normalized and does not include browser voice gain/fade.

The existing Audio Probe creates fixed native sine and saved-note technical fixtures and checks restore/compiler source and control equality. The standard compiled DSP test suite exercises both rates, 128 vs 4096 frame chunk equality, padding, expected sine RMS/frequency, note/rest/loop windows, hash and unsupported input rejection. These tests are not user-music creation or benchmarks. [Native CI run 46743614101](https://github.com/wgabel/orbit2/actions/runs/46743614101) passed all five new native tests at both rates, 167 compiler tests in total, Agent Kit and published playback checks. This validates the first narrow rendering path, not throughput or musical quality.

### S4b2 contextual samples and transport inputs (implementation in review)

Implementation: [PR #263](https://github.com/wgabel/orbit2/pull/263).

Manifest schema 2 adds the compiler's explicit ordered transport input names and one optional graph-qualified native tap. Regenerate the temporary manifest with the current probe; the ordinary patch schema and Python Agent Kit are unchanged. The exporter now accepts the native beat-only and beat/reset layouts and uses the existing seven-channel absolute clock and saved BPM to supply the ordered phase lanes before pattern actions. It rejects unknown layouts and continues to reject live/manual action sources. A single native dynamic selector can capture a reachable input or output in the same execution as the master, including inside a composite. Master aliases and unreachable addresses fail explicitly (use master capture for a master alias). No new DSP or separate voice re-render.

~~~sh
dotnet run --project tests/Orbit.Audio.Probe/Orbit.Audio.Probe.csproj --configuration Release -- --export-saved-patch input.orbit2.json manifest.json --tap GRAPH_GUID NODE_GUID PORT_GUID output
ORBIT_FAUST_DIR=/path/to/node_modules/@grame/faustwasm node scripts/native-patch-render.mjs manifest.json new-output-dir 48000 2
~~~

The optional `tap.f32` contains the selected native signal, not necessarily audio (a clock or control port is also observable). The report records its graph/node/port/direction and signal type, channel, selector identity, file byte count and hash separately from master, which remains pre-envelope. Both channels are captured concurrently with the same sample origin and chunk boundaries; effect state is not reset when a section is read. No output is connected to speakers. The duration/rate/chunk limits remain unchanged; two channels at 20 seconds/48 kHz retain 7.68 MB of Float32 samples before encoding and runtime overhead. No claim about browser/device performance.

Fixed technical fixtures exercise beat-only phase, synchronized clock/reset pulses, free-seconds pattern timing, unreachable-tap rejection, nested voice before a tempo-synchronized delay, delay tail during a dry rest, and native master parity with tap disabled/enabled and chunk sizes 128/4096 at both rates. Remaining verification: actual CI, independent direct/native timing comparisons beyond these fixtures, macro-focused cases if needed, browser capture equivalence and end-to-end feasibility cost (S4c). No creative generation in CI.

### S4c1 native feasibility measurements (implementation in review)

Implementation: [PR #264](https://github.com/wgabel/orbit2/pull/264).

S4b2 merged in [PR #263](https://github.com/wgabel/orbit2/pull/263); [CI](https://github.com/wgabel/orbit2/actions/runs/46745474210) passed 173 compiler tests, including paired master identity, contextual dry voice and synchronized delay tail, beat/reset, free-seconds and two-rate chunk continuity. This establishes bounded fixture correctness, not a complete acoustic feasibility verdict.

Use the opt-in fixed-fixture measurement runner, separate from ordinary CI and the Python release:

~~~sh
dotnet run --project tests/Orbit.Audio.Probe/Orbit.Audio.Probe.csproj --configuration Release -- probe-fixtures
ORBIT_FAUST_DIR=/path/to/node_modules/@grame/faustwasm node scripts/measure-native-patch-render.mjs probe-fixtures new-measurements 48000 20 3
~~~

Run from the same checkout/build, set ORBIT_REVISION to its Git SHA if available, and repeat at 44100 for a second rate. Output directory must not exist. Four fixed profiles: sine, looping Notes, nested voice with delay, and the same nested patch with a concurrent contextual tap. The runner repeats each three to five times, with 1–20 seconds per request, checks raw sample identity and paired master identity, and retains per-trial native manifests/sample files, stage timings and `feasibility.json` summaries. Native import/export uses a built Release probe (no build), each cold request starts a new exporter and Node process; OS caches are not cleared. Cold wall time includes export and sample/report writes, not verification file reads or build. Warm measurements use one primed WASM runtime per profile, fresh DSP state each trial, include sample encoding and hashing but exclude native export, startup and file writes. Thus cold/warm scopes differ deliberately; do not present their ratio as a pure caching speedup.

Native exporter records read/restore, graph compile and pre-serialization peak working set. JS report records runtime initialization, compiler, processor creation, control binding, scheduling, vendor render, finite validation/copying, encoding/hash and sample write timing. The vendor render call includes its internal allocations and copying, not pure DSP kernel time. Timers themselves impose overhead. Memory reports are process high-water marks with explicit measurement boundaries, not exact per-request or combined peaks; warm parent lifetime includes previous profiles. Total retained raw output and intermediate files are bounded by settings (e.g. 3 repeats at 48 kHz/20 s across 5 cold channels = 57.6 MB raw samples). Use median and min/max across repeats; separate full request, processing and vendor render throughput. The existing required two-rate context fixture logs one timing observation without adding any render or timing pass/fail threshold. Shared CI timings are diagnostic, not device guarantees or a full cold/warm benchmark. Independent local runs are still required for the feasibility decision.

No new performance result from the development environment: Node is available, .NET SDK and GitHub DNS are not. S4c2 requires real repeatable native measurements, representative larger musical patch, contextual browser/pre-envelope equivalence and decision; retain fallback to supplied audio. The independent musical comparison remains open. Do not extrapolate 20-second results to hour-long compositions.

### S4c2 repeated native measurements (in review)

Implementation: [PR #265](https://github.com/wgabel/orbit2/pull/265).

S4c1 merged in [PR #264](https://github.com/wgabel/orbit2/pull/264), [CI run 46749572605](https://github.com/wgabel/orbit2/actions/runs/46749572605/job/143009735380). The existing two-second context fixture printed these first native observations (CI merge revision `61d264c368d58cb204bbaed08a128a5cf5dc2f27`; one shared Node test process with an already initialized runtime and cached source, not a cold request):

| Stage | 44.1 kHz | 48 kHz |
| --- | ---: | ---: |
| Requested frames | 88,200 | 96,000 |
| Processed frames | 88,320 | 96,000 |
| Scheduling | 8.94 ms | 13.04 ms |
| Vendor render | 14.97 ms | 14.69 ms |
| Validation/copy | 2.41 ms | 2.63 ms |
| Total processing | 26.35 ms | 30.37 ms |
| Processing throughput | 75.9x | 65.9x |
| Instance creation | 10.87 ms | 14.68 ms |
| Source compilation request | 0.37 ms | 0.37 ms |
| Shared Node process peak RSS | 182,524 KiB | 185,696 KiB |

The common native manifest reports 5.2773 ms read/restore, 4.1468 ms graph compile and 81,858,560 bytes pre-serialization peak working set. That fixture process is also shared. These are isolated stage observations, not end-to-end cold costs, and the sample size is one per rate. Do not treat the two rates as a controlled speed comparison.

To obtain repeatable full-request measurements without expanding ordinary CI, the existing Build and deploy workflow has an explicit PR-only `native-render-feasibility` label. With the normal runtime build enabled it runs the existing measurement runner after technical fixtures are generated: four fixed profiles, 20 s, three cold and three warm trials per profile at each of 44.1/48 kHz. The label is additive, not a bypass of functional checks and not an extended editor benchmark request. The workflow logs scoped summaries and uploads just the two JSON reports for 14 days; it does not upload raw audio or generate creative compositions. A normal main push or unlabeled PR omits both steps. Local opt-in command remains available. The step is bounded to eight minutes, and hash/identity or execution failures fail the build rather than producing a misleading measurement. No speed threshold or production audio change.

After the labeled native run, record the actual results and limitations. A representative larger musical patch, browser/pre-envelope contextual parity and independent musical comparison are still pending; these short fixtures cannot establish full adoption or hour-long rendering capability. S4c3 owns the remaining evidence and feasibility decision.

### S4c3a representative saved voice cost (implementation in review)

Implementation: [PR #266](https://github.com/wgabel/orbit2/pull/266).

S4c2 merged in [PR #265](https://github.com/wgabel/orbit2/pull/265). [Labeled CI run 46751411748](https://github.com/wgabel/orbit2/actions/runs/46751411748) succeeded; [artifact 15542364405](https://github.com/wgabel/orbit2/actions/runs/46751411748/artifacts/15542364405) retained both reports. Archive SHA-256 `df10a3af6eda7ae35467e090e5090310debe5c7316495a3ef00f6639acaa00f9`. Actual tested PR merge revision `81809c4357660a38d5c90d96bc3a8c4c79faa305`, Linux x64, Node 24.22.3, 4 logical CPUs AMD EPYC 9V74, approximately 16 GB RAM. 48 measured renders plus warm-up, each 20 seconds; three repeats per mode/rate/profile. Median milliseconds:

| Profile | 44.1 kHz cold | 44.1 kHz warm | 48 kHz cold | 48 kHz warm |
| --- | ---: | ---: | ---: | ---: |
| Sine | 1419.906 | 50.005 | 1447.817 | 54.038 |
| Notes | 1568.917 | 145.470 | 1590.312 | 157.594 |
| Context | 1635.225 | 164.331 | 1654.097 | 177.216 |
| Context + tap | 1680.850 | 177.499 | 1676.392 | 190.758 |

Context + tap at 48 kHz: cold 11.93x realtime, reused runtime 104.84x. Cold range 1665.07–1690.44 ms, warm 189.74–190.86 ms. Cold native export process wall median 1226.528 ms; native read/restore 146.470 ms, graph compile 69.250 ms. Node process wall median 447.999 ms. Scheduling 66.110 ms, vendor render 100.532 ms, validation/copy 19.577 ms. Cold Node peak 148.07 MiB, native pre-serialization peak 58.88 MiB; warm parent lifetime peak 229.05 MiB, includes prior profiles. Both rates passed all repeated and paired master hashes. Scopes differ; these are not additive medians, combined RSS, pure cache speedups or device guarantees.

The next opt-in workload uses the exact repository [Iron Tide reference](foundations/bass-lab-ii/iron-tide.orbit2.json), Git blob `b1c0881cf9261b190befcb8379d96b337fc70c58`. The [case study](foundations/bass-lab-ii.md) identifies 49 nodes, 63 connections, 22 oscillators (11 pitched plus modulators), five parallel bass layers, 80 BPM and 12-second looping phrase. It is a reconstructed solo reference, not the original listener-rated audio or a full composition. No parameter, route, ID or saved-byte edits are authorized for the experiment. Measure from transport zero and capture the first branch's final Gain output feeding the five-way mix (graph ...0001, node ...009b, port ...009f), not an independently synthesized voice. Native export preflight rejects unsupported inputs, invalid import or unreachable tap; record failure rather than silently substitute a simplified patch. A rejected reference may require a separate native compatibility investigation.

~~~sh
ORBIT_FAUST_DIR=/path/to/node_modules/@grame/faustwasm node scripts/measure-native-patch-render.mjs probe-fixtures new-reference-measurements 48000 20 3 --iron-tide
~~~

Same built probe and fresh output prerequisites. This mode selects only the two reference profiles (master and concurrent tap), not the four small fixtures. Native source and patch hashes must agree across each repeated export; master sample hashes must agree across cold/warm and both observation modes. Verify exact finite Float32 bytes, report sample peak, RMS and above-unit sample count for the first cold output of each profile outside timed request (hashes establish repeat identity); reject a completely silent master or chosen tap. No normalization, clipping or playback. Above-unit sample count is not true peak or loudness. This is a technical measurement, not listener validation. Apply `native-render-reference` label to a runtime PR for 20 seconds/three repetitions at both rates; it takes precedence over `native-render-feasibility` if both are present. Reuse existing bounded report upload, no routine CI addition. S4c3b still requires contextual native/browser pre-envelope equivalence and decision; no broader adoption or hour-long speed claim yet.

#### Native control binding correction (PR #266)

The first reference-only CI run [46755894829](https://github.com/wgabel/orbit2/actions/runs/46755894829/job/143031481007) reached native saved-patch export and WASM initialization, then failed on `p_ba550002000040008000000000000002_ba55000200004000800000000000000e` (Iron Tide Note Sequencer `pattern-velocity`). The saved graph consumes pitch and gate rather than velocity. The native emitter registers the default velocity slider while producing its multi-output tuple; Faust may optimize the unused branch and slider away. Production [FaustNodeFactory](../../src/Orbit.Infrastructure/wwwroot/audio/Faust/FaustNodeFactory.js) already accepts optimized-away initialization controls. The developer renderer had incorrectly required every declared control to survive compilation.

Match that initialization behavior narrowly: a missing parameter is accepted only if its safe native identifier has an exact hslider declaration in the hashed native source. Report every such omission in `optimizedAwayControls` (sorted), do not silently invent a value or alter source, reject undeclared or ambiguous controls, and keep selected tap binding mandatory. Actual source/patch identity and sample checks remain unchanged. The new native pitch + trigger fixture consumes no velocity and verifies reported pruning and non-silent output at both sample rates. No production playback or reference patch change. Rerun the same labeled PR before drawing performance conclusions.
