# Offline Agent Kit — quick start for music agents

[Technical contract](agent-kit.md) · [Music creation](../examples/README.md) · [Incremental workflow](../examples/incremental-composition-and-analysis.md)

## 1. Start with matching native metadata

Use Python 3.11+ and the standard library only. Obtain the Python package and the native exports from the same Orbit 2 revision. For a published build, retrieve [the deployed kit pointer](https://wgabel.github.io/orbit2/agent-kit/latest.json), check its nativeCommit/nativeBuild against the app's [build manifest](https://wgabel.github.io/orbit2/build-manifest.json), download its pinnedUrl and verify the archive SHA-256. Before the first successful S12 deployment, a maintainer must generate matching exports using the [technical contract](agent-kit.md). Do not reconstruct a catalog from guessed keys or old patches. The native application is needed for actual playback, not for offline patch construction.

From a repository checkout in PowerShell (replace the data path with the actual matching export directory):

```powershell
$env:PYTHONPATH = "$PWD/tools/agent-kit"
$env:ORBIT_AGENT_KIT_DATA = "C:/orbit-data"
python -m orbit2 nodes list
python -m orbit2 nodes describe generator.note-sequencer
python tools/agent-kit/examples/generate_examples.py --data $env:ORBIT_AGENT_KIT_DATA --output ./generated-examples
python -m orbit2 patch validate ./generated-examples/two-voice-phrase.orbit2.json
```

The example script is [generate_examples.py](../../tools/agent-kit/examples/generate_examples.py). In an extracted consumer kit, start from its root and use:

```powershell
$env:PYTHONPATH = "$PWD"
$env:ORBIT_AGENT_KIT_DATA = "$PWD/catalog"
python -m orbit2 nodes list
python examples/generate_examples.py --data $env:ORBIT_AGENT_KIT_DATA --output ./generated-examples
python -m orbit2 patch validate ./generated-examples/two-voice-phrase.orbit2.json
```

Packaged Catalog.load verifies the manifest checksums; pass expected_commit to require an exact native revision. Read START.txt and manifest.json. The kit contains selected version-pinned guides; omitted links point to the matching repository revision. No internet is necessary to execute the examples after extraction.

**Consumer workflow:** extract the matching kit in the agent's working environment, generate and validate patch JSON there, and deliver actual downloadable files to the requester. Do not use repository commits, PRs or GitHub CI to generate individual compositions. CI verifies the software and its reusable test fixtures; it is not the music-authoring environment. If the published archive is inaccessible, recover a matching existing build artifact or obtain the ZIP from the owner; do not trigger a new CI run solely to compose music.

## 2. Choose a musical approach before generating

- Read the applicable [music instructions](../agents/music-instructions.md), [instrument selection table](../examples/instrument-recipes.md), and genre/score guides from the [music index](../examples/README.md). For a whole piece, define the role-by-section matrix, actual notes and gestures, timing, transitions and ending before constructing the graph.
- Use small, musically meaningful checkpoints. Test the main voice, then the central musical relationships early. A successful solo is not proof of a successful combined arrangement. Follow [whole-piece gates](../examples/musical-composition-validation.md) and the incremental workflow.
- Discover actual instrument parameters, types, units, bounds, choices and active ports from the catalog. For pitch use native semitone tracking and correct reference tuning; for articulation use Gate or Trigger according to the instrument. A sequencer in pitch-only mode will not strike a pluck. A velocity cable does not create dynamics if the destination base saturates. The Master Output accepts only one incoming Audio connection; route multiple voices through `processor.mixer` (summed `audio-in`, single `audio-out` to Master). Use incoming connection amounts for relative levels.
- Design complementary layers, not a mandatory number of nodes. Prefer useful register, rhythmic and timbral differences; retain silence and headroom. Do not copy a positive listener rating to a new variation.

## 3. Example artifacts

The executable examples are deliberately short teaching sketches, not a finished piece and not the Phase 7.8 controlled comparison.

| Output | Demonstrates | Scope |
| --- | --- | --- |
| lead-checkpoint.orbit2.json | Native pluck, Notes-mode sequencer, pitch/trigger/velocity routing | 32 eighth-note slots at 96 BPM; 10-second loop |
| two-voice-phrase.orbit2.json | Preserve the lead; add a separate lower marimba response and a second phrase variation | Same loop and tempo; both lines have intentional rests |
| composite-study.orbit2.json | Instantiate a native drone template twice, sum both through a Mixer into the root master, lay out the child graphs | Continuous sound sketch; manual stop |
| evidence.json | Exact patch and catalog hashes, offline validation and explicit missing evidence | No measured or listening claims |

The A-minor phrase example uses separate sequencers so the lower response is not a copy of the melody. The pluck and marimba are monophonic; repeated strikes can retune existing tails. Both roles enter a shared Mixer with conservative initial connection trims; the Mixer is the only source feeding Master Output. These trims are not measured headroom guarantees. The drone example teaches identity remapping and graph access, not layer balance. Import on stopped transport, start with low listening level, and stop manually. Native import in CI is distinct from actual playback.

## 4. API at a glance

| Task | API |
| --- | --- |
| Discover | Catalog.load(directory), list_nodes(category), describe(key), list_composite_templates() |
| Leaf graph | Patch.create(title, catalog=..., tempo=...), add_node(key, alias=..., **parameters), get_node(alias), list_nodes(), get_node_by_id(id) |
| Leaf parameters | Node.get(key), set(key, value), set_parameters(values), describe_parameter(key), list_ports(active_only=True) |
| Route | connect(source, output_key, destination, input_key, amount=...), modulate(source, output_key, destination, parameter_key, amount=...), list_connections(), is_connection_active(id) |
| Leaf edits | set_connection_amount(id, amount), disconnect(id), remove_node(node) |
| Patterns and envelopes | NoteStep(note, gate_length, velocity, timing_offset), configure_note_pattern(node, steps, **settings), read_note_pattern(node), configure_envelope(node, mode=..., **settings), read_envelope(node) |
| Composite access | Patch.load(path, catalog=..., allow_composites=True), list_graph_ids(), get_graph(graph_id), list_macros(graph_id, node_id) |
| Scoped insertion | patch, id = patch.with_node(key, graph_id=..., **parameters) or patch.with_composite(key, graph_id=...) |
| Scoped connection | patch, id = patch.with_connection(graph_id, source_node_id, source_port_id, destination_node_id, destination_port_id, amount=...) |
| Scoped edits | patch = patch.with_parameters(graph_id, node_id, values); patch, id = patch.with_macro(graph_id, node_id, name=..., bindings=...); patch = patch.with_macro_changes(graph_id, node_id, macro_id, **changes) |
| Preserve and deliver | patch = patch.with_layout(graph_id), patch.validate().raise_for_errors(), patch.to_dict(), patch.save(path) |

Scoped operations return a new patch; retain the returned object. Legacy leaf handles are not transferable to a new patch. Native macro targets use child node/parameter IDs, atZero/atOne and exponent; existing input associations are preserved but cannot be authored offline. Composite deletion, rich annotations and DSP execution are unsupported. Layout is explicit; it does not change musical state. See the [technical contract](agent-kit.md) for precise support boundaries.

### Score timing analysis (7.8-S3a)

`from orbit2 import analyze_note_pattern` exposes a read-only report for a native Note Sequencer node, e.g. `analyze_note_pattern(seq, bpm=96)`. The optional `window=(start, end)` uses the sequencer's native unit (beats for synchronized patterns, seconds for free timing); default is the initial cycle. The result includes active slot data, ideal continuous-time onsets/gate ends, inherited velocity/length, stored MIDI and clamped reference-relative pitch, register and articulation summaries. Overlapping prior gates are included with `onsetInWindow: false`; pitch-only and live patterns return no predicted note events. The window is bounded to 10,000 expanded slot visits. No patch mutation, measured sound, sample-accurate playback, automatic role inference or audio quality claim. Full patch report and section analysis are available through the S3b API below; see the [S2 contract](../examples/incremental-composition-and-analysis.md#s2-structural-analyzer-contract).

### Whole-patch structural report (7.8-S3b)

`from orbit2 import analyze_patch, analyze_patch_file`. Use `analyze_patch(patch)` for independent initial-loop reports or `analyze_patch(patch, window=(0, 20), sections=[{"id": "intro", "start": 0, "end": 5}])` for explicit common-window analysis. Window and section coordinates are **seconds**, regardless of sequencer timing mode. Assign roles with `roles=[{"id": "lead", "label": "Lead", "nodes": [{"graphId": graph_id, "nodeId": sequencer.id}]}]`. IDs are graph-qualified; ambiguous or nonexistent addresses fail. Unassigned sources are not guessed. Role counts cover only explicitly assigned supported sequencers; non-sequencer mappings make the role incomplete. Gate-overlap seconds sum programmed control durations, not measured audible activity.

CLI: `python -m orbit2 --data catalog patch analyze my.orbit2.json --settings analysis-settings.json`. The optional settings JSON contains only `window` (two seconds values), `sections` and `roles` as above. Without settings, each sequencer's initial cycle is reported separately. Valid composite graphs are discovered, including saved child patterns; rack/macro routing is not yet resolved. No inferred song duration or meter. Report v1 records exact file SHA-256 (canonical snapshot SHA-256 for the in-memory API), catalog snapshot hash and verified release identity if present. Exact repetition groups compare equal-length, grid-aligned sections by nominal note/rest/tie tokens; non-aligned sections have no exact-token comparison. The report uses a shared 10,000 expanded-slot budget (including phrase scans) and at most 64 caller-defined sections. Route and static mix inspection are described below; acoustic and listener evidence remain unavailable.

### Routing and static mix evidence (7.8-S3c)

The whole-patch report now includes `routes.graphs`: graph-qualified connection IDs, native port types and activation, signed saved amounts, Audio paths to root Master Output, alternative branches, mixer input coefficients and native Gain/output-gain bases with modulation references. `configuredAudioPath` includes zero-amount active cables; `nonzeroAmountPath` requires a path whose saved cable coefficients are all nonzero. Neither implies audible output. A Pitch-only Note Sequencer keeps its Gate/Trigger/Velocity ports active, but the emitter suppresses their signals. These edges retain `active: true` and report `sourceSignalStatus: "suppressed"`; they do not count as eligible articulation routes. Other signals are `notEvaluated`, not assumed audible. The report flags disconnected audio generators, missing audited Gate/Trigger/excitation inputs and zero audio coefficients. Pluck may use independent audio excitation; no articulation requirement is inferred for arbitrary generators. `routes.roles` lists assigned audio sources and direct sequencer control links to possible instruments, without guessing role ownership. Child graphs and rack/macro crossings are explicitly partial, and mute/bypass states are recorded without simulating their runtime effect. Report values describe configuration, not measured loudness, clicks, timbre or listening quality. The existing two-voice teaching example is covered by a catalog-backed route test; its trims remain initial design values, not acoustic measurements.

## 5. Evidence-labeled musical references

Use the [foundation catalogue](../examples/foundations/catalogue.md) rather than treating test fixtures as artistic models:

- [Breathing harmonic drone](../examples/foundations/breathing-harmonic-drone.md): original listener-validated sonic character and independent audio analysis; original can overload and has subsonic content. Do not blindly audition or copy its gain staging.
- [Bass Lab II](../examples/foundations/bass-lab-ii.md): Iron Tide and Abyssal Machinery rated Great in independent previews; native playback and in-context composition use remain unverified.
- [Waveform Layer Labs](../examples/foundations/waveform-layer-labs.md): listener-rated independent previews support complementary layers and restrained humanization; not native render evidence. Original archive assets are not in the repository.

Keep references linked to their provenance. Do not ship unavailable conversation archives or claim that a current native preset reproduces a rated preview.

## 6. Handoff

Deliver the patch JSON, its generation script and matching build/metadata identity, and state actual offline validation, native import, acoustic and listener outcomes separately. Record the intended duration or looping behavior, required role relationships and any unresolved limitations. Never use a structural pass as proof of musical quality. Do not create a substitute Python synthesizer to claim native playback.
