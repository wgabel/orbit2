# Shared components and design system

[Architecture overview](../architecture/overview.md) · [Roadmap](../roadmap/overview.md)

Related: [canvas](canvas.md) · [parameters and modulation](../core/parameters-and-modulation.md).

### Shared canvas and component standards

Every root canvas and nested canvas uses the same editor and viewport behavior. A canvas is a view over a signal graph, not a separate audio engine.

Non-signal note cards, group frames, authored labels and planned responsive visibility follow the same semantic theme tokens and geometry; see [patch annotations](patch-annotations.md) for their distinct interaction contract.

- Pan freely along both axes using a background drag (middle mouse or space + drag also works over nodes). Panning must not move graph nodes.
- Zoom with the wheel (anchored at the pointer) or two-finger pinch (anchored at the moving midpoint). Keep the 25–400% range. Triple-tap/click empty canvas to fit; canvas-focused keyboard shortcuts F, +/− and 0 provide accessible alternatives. No persistent zoom buttons, percentage or Fit toolbar on either layout. See [gesture-only canvas navigation](canvas.md#gesture-only-canvas-navigation) ([PR #69](https://github.com/wgabel/orbit2/pull/69), implemented).
- Keep the top controls compact. The original desktop toolbar composed node catalog and root-owned playback/transport; the unified toolbar below supersedes it. Phase 6.21.1 (implemented, [PR #60](https://github.com/wgabel/orbit2/pull/60)) adds a CSS-responsive shell for narrow screens and short coarse-pointer landscape screens: two tokenized 44 CSS-pixel rows, compact breadcrumbs/BPM/Play/Stop, original floating zoom (removed by PR #69), and on-demand existing controls behind Nodes, Outline, Edit, View and More. The same mounted components and graph state are reused on either layout. The workspace delegates viewport actions to its active canvas reference while retaining the keyed canvas lifecycle. The canvas fills the remaining height; counts remain non-interactive viewport overlays, and desktop-only gesture hints are hidden on mobile. Phase 6.21.2 (in review, [PR #61](https://github.com/wgabel/orbit2/pull/61)) adds named mobile sheet headings, touch-sized close controls, contextual Edit actions, selection tools, focus restoration and single-entry Escape/Back navigation. See [Phase 6.21](../roadmap/editor-and-effects.md#phase-621--canvas-first-workspace-and-node-library-planned) for the planned panel refinements and node library.
- Unified workspace shell (6.21.2 follow-up, [PR #77](https://github.com/wgabel/orbit2/pull/77)): one compact desktop top bar, split mobile top/bottom bars. Reuse the same icon-and-label navigation, tempo/playback buttons, panel state and existing components. Desktop popovers anchor to the selected toolbar action and clamp to the available workspace; mobile panels become sheets. Do not introduce a persistent desktop bottom toolbar or duplicate commands. Use tokenized spacing, height, colors and focus states; the piano dock alone may reserve an optional desktop bottom row. See [canvas contract](canvas.md#canvas-first-responsive-workspace-62116213-implemented).
- Show the running editor's compact build number next to Orbit 2 in the shared header; the full commit is available in its tooltip/accessibility label. Keep the existing two mobile header lines and use semantic caption styling. See [release identity and cache invalidation](../getting-started/deployment.md#browser-release-identity-and-cache-invalidation) ([PR #72](https://github.com/wgabel/orbit2/pull/72)).
- Store viewport pan and zoom separately for each graph. Preserve them when navigating between root and child canvases. Use a single world-to-screen transform shared by nodes, ports, connections and hit testing: screen = world × zoom + pan.
- Render patch cables using short same-color rigid sleeves at the actual port anchors and a **single gently sagging cubic Bézier** between the cap ends, without a separate midpoint join (implemented sleeves in [PR #90](https://github.com/wgabel/orbit2/pull/90), continuous-cubic refinement in [PR #93](https://github.com/wgabel/orbit2/pull/93); see [connection geometry](annotations-and-connections.md)). Use the shared path and hit geometry for draft, connected and selected wires; keep endpoints attached during node movement, pan and zoom. Sleeves are thicker cable sections, not silver plug caps.
- Input ports appear on the left, outputs on the right, with accessible names and adequate hit targets. The port shape encodes signal type, not direction. Use both labels and shapes so color is never the only distinction.

#### Visual vocabulary

Contextual actions are a shared canvas dialog ([PR #71](https://github.com/wgabel/orbit2/pull/71)): a cursor-positioned popup for desktop and a touch-sized bottom sheet for long press. Use semantic surface, border, spacing, radius and error tokens, existing button variants, and an unscaled viewport overlay rather than node/world-relative controls. Show only applicable actions; explicit Close, Escape and backdrop dismissal are available. See [canvas context contract](canvas.md#contextual-canvas-actions).

All nodes have a filled background and a category-specific accent from shared semantic theme tokens. [PR #62](https://github.com/wgabel/orbit2/pull/62) (6.21.3, merged) introduces the presentation-owned `NodeAppearanceCatalog` and shared `NodeAppearanceIcon`. The library, node frames, outline, preset selector and composite breadcrumbs reuse this catalog. Category colors have their own theme keys; the existing role colors and signal/port semantics are unchanged.

| Node category | Accent |
| --- | --- |
| Audio generators | Cyan / blue |
| Modulation | Mint |
| Effects | Purple |
| Sequencing & timing | Amber |
| Processing & mixing | Orange |
| Composites & instruments | Pink |
| Input / output & canvas | Slate |

A sine used as an LFO remains the same generator implementation: its displayed category changes to modulation while retaining its waveform icon. Processor roles remain independent from category accents. Instantiated composites use their common composite type icon; registered templates have recognizable instrument-family icons in the library. The catalog includes a fallback for new registered types; add specific metadata for each new type. Icons are decorative for assistive technology because labels communicate the same meaning.

| Signal kind | Port shape |
| --- | --- |
| Audio | Circle |
| Modulation / continuous control | Diamond |
| Trigger | Triangle |
| Gate | Square |
| Clock | Hexagon |

Map these presentation shapes to the existing domain port kinds; introduce future kinds only when their domain semantics exist. Audio channel count is a label, not a separate signal kind.

The [piano dock](../instruments/pitch-control.md#phase-723--note-source-in-review) is a shared presentation component ([PR #70](https://github.com/wgabel/orbit2/pull/70), merged). Tokenized compact and tall key heights, fixed-width pitch meter, compact target/control row, piano-specific color tokens and responsive one-/two-octave geometry preserve stationary key targets. The mobile dock reserves a row above the bottom navigation instead of covering the canvas.

#### Design token and theme system

The design system is a presentation-owned boundary. Static visual values must have a single JSON source, independent of markup, application commands and audio processing. Each root canvas and nested canvas uses the same semantic tokens and shared component styles.

| Level | Responsibility | Example |
| --- | --- | --- |
| Primitive | Raw shared palette, spacing, font sizes, radii, opacity and motion | `primitive.color.ink-950` |
| Semantic | Visual purpose independent of the widget | `semantic.color.generator` |
| Component | Reusable widget dimensions or semantic aliases | `component.node.min-width`, `component.slider.modulation-color` |

The base file is `src/Orbit.UI/DesignSystem/design-tokens.json`; `Themes/dark.json` and `Themes/light.json` supply the same semantic color keys. A theme cannot redefine component sizes: both themes share the same interaction geometry. Domain role colors, selection/focus, errors and modulation use semantic keys. New UI components should reference those keys instead of duplicating their values.

~~~mermaid
flowchart TD
    J["Shared token JSON"] --> G["Build-time generator"]
    T["Dark and light theme JSON"] --> G
    G --> V["Generated CSS variables"]
    V --> B["Base CSS"]
    V --> C["Component styles"]
    B --> R["Root and nested Blazor views"]
    C --> R
~~~

JSON aliases use `"{primitive.color.generator-blue}"` syntax and compile into CSS variable references. The deterministic generator validates token names, flattened name collisions, missing and circular references, and matching theme keys. It emits `wwwroot/css/tokens.css`, which is tracked and loaded before the base and component styles. CI verifies regenerated output and all published CSS assets; there is no runtime JSON reader or styling framework. Dark is the default, light can be activated by setting `data-theme="light"` on the HTML root. Theme selection UI/persistence is a future concern.

Example use in a shared node stylesheet:

~~~css
.node-frame {
    min-width: var(--component-node-min-width);
    border-radius: var(--component-node-border-radius);
    background: var(--semantic-color-surface);
}
.node-frame--generator {
    border-color: var(--semantic-color-generator);
}
~~~

Keep layout structure in CSS and markup, with numeric styling constants in JSON. Reuse token-based component styles for repeated UI controls (the existing button, slider and validation message are migrated). Only computed presentation geometry such as port coordinates, canvas transforms, live modulation percentages and Bézier path points can be provided dynamically by code. Parameter bounds, units, sample rates, transport settings, zoom interaction limits and graph rules are functional values, not visual tokens.

#### Reusable presentation building blocks

| Component | Single responsibility |
| --- | --- |
| GraphCanvas | Compose viewport, graph nodes, connections and local interaction state for any graph |
| CanvasViewport | Coordinate conversion, pan, zoom and viewport state |
| GraphCanvas | Shared pointer gestures, viewport transform and keyboard navigation |
| PerformanceMonitor | Shared passive toolbar indicator and expandable diagnostics; token-based panel, local reset; independent of graph/canvas state (7.3.1 implemented, [PR #53](https://github.com/wgabel/orbit2/pull/53)) |
| NodeFrame | Shared node background, category accent, header, input/output layout and content slot |
| NoteCard / NoteEditor | Presentation-only text, semantic accent, header, resize, collapse and isolated unscaled text draft (6.19.1, implemented) |
| DescriptionEditor | Unscaled node alias/description or cable label editor, shared annotation draft lifecycle (6.19.2, implemented) |
| VisualGroupFrame / VisualGroupEditor | Background frame, header drag, frame-only resize, explicit membership and unscaled metadata draft (6.19.3, implemented) |
| PatchOverviewEditor / PatchOverviewSummary | Patch-wide protected metadata draft and read-only summary, reused by PatchManager for active and saved documents (6.19.4, implemented) |
| AnnotationMarker / AnnotationDetailPolicy | Shared screen-scaled title/marker detail and per-canvas visibility, with selection reveal and stable authored geometry (6.19.7, implemented) |
| PatchOutlinePanel / PatchOutline | Searchable, bounded hierarchy of committed graph-qualified targets, with explicit locate/open actions (6.19.8, implemented) |
| Node help | Presentation-only `NodeHelpCatalog`, one delegated unscaled port hint per canvas, an explicit header `?` trigger and viewport popup/mobile sheet. Keep typed ports and cable gestures unchanged; separate built-in help from authored node descriptions ([PR #94](https://github.com/wgabel/orbit2/pull/94), in review). |
| PortConnector | Render shape, label, typed endpoint, hit area and connection gesture |
| ConnectionLayer / ConnectionPath | Render and hit-test Bézier connections using shared port geometry |
| ParameterSlider | Name, unit, editable numeric base value, min/max, range slider, inline error, modulation band and effective marker |
| ValidationMessage | Consistent field-level error presentation directly below an invalid value box |

Razor markup composes reusable components; code-behind handles presentation interaction. Domain validation and application commands remain authoritative. Node-specific views supply definitions and content, rather than duplicating viewport, slider, port or connection code. Theme tokens and reusable styles live in the UI project, never in Domain. Razor components using DOM event directives such as `@onclick` must import `Microsoft.AspNetCore.Components.Web`; without that import a clean build can emit literal, inert HTML attributes. Verify actual event behavior in the published editor, as in the outline regression in [PR #39](https://github.com/wgabel/orbit2/pull/39).

#### Compact parameter blocks and multiband EQ redesign (approved design; implementation pending)

The EQ editor must be usable without zooming out merely to see its controls. The compact layout, toolbar, alternating blocks, help and shared width variant merged in [PR #233](https://github.com/wgabel/orbit2/pull/233) with required CI passing. The audio-only port contract merged in S3d ([PR #240](https://github.com/wgabel/orbit2/pull/240)); [full CI run #46279209828](https://github.com/wgabel/orbit2/actions/runs/46279209828) passed, including the published EQ interaction scenario. The functional redesign is merged and automatically verified; the original image upload and physical-device usability confirmation remain pending. See the [6.12.1 milestone](../roadmap/foundation.md#multiband-eq-delivery-6121).

**Shared components and visual rules**

Independent foundation (merged and CI verified, [PR #237](https://github.com/wgabel/orbit2/pull/237)): `IndexedItemToolbar` accepts a controlled `IndexedItemSelection` (zero-based selection, one-based display, bounded previous/next) and typed selection/add/remove callbacks. `ParameterBlockGroup` provides the alternating bordered theme surfaces, and `ParameterSlider.Compact` with optional `ShortLabel` reuses the same editors and command handlers in a horizontal grid. Compact rails show endpoint labels only; full names remain accessible and have a native title fallback. The shared compact label ([PR #238](https://github.com/wgabel/orbit2/pull/238), merged and CI verified) now uses the existing delegated unscaled connector-help surface: hover and keyboard focus preview help; explicit activation pins or dismisses it, including on touch. Full parameter names and descriptions come from the shared slider, and ordinary numeric/range inputs remain independent. EQ integration selects a 320 px Wide frame via presentation metadata (Standard remains 240 px); browser fit assertions passed in PR #233. Existing default slider layout and parameter semantics are unchanged.

- Extend the existing shared `NodeFrame`, `ParameterSlider`, help/popup mechanism and `NodePresetSelector`; do not create an EQ-specific copy of them. Allow a compact horizontal parameter presentation when suitable. Keep the label, native range, and narrow editable numeric box on the same row, with the rail limits beneath the rail when useful. Preserve exact value entry, select-on-first-focus, validation, units, display scaling and existing command/gesture semantics.
- A reusable parameter-block group provides alternating lighter and darker theme surfaces, a visible border around each block, consistent padding, and stable grid alignment. Use the existing JSON design-token pipeline and both themes, with sufficient text/slider/border contrast. No individual parameter icons. Use short visible labels where helpful and full accessible names independently of the visible text.
- The existing popup/help infrastructure supplies full names and a short explanation for abbreviated controls, on desktop hover/focus and through an explicit accessible touch action on the label. Reuse an unscaled viewport overlay where appropriate; do not capture slider drags, numeric focus, node movement, pinch or port gestures. Do not invent a separate EQ tooltip service. Help must not edit graph state.
- A reusable indexed-item toolbar presents exactly five aligned cells: previous, current one-based item number, next, add, remove. Use symbols `<`, number, `>`, `+`, `×`; no band-selection dropdown or visible action words. The index is read-only. Expose meaningful accessible names and shared help; disable actions at their actual limits, and use the shared danger treatment for remove (red). The toolbar receives selection and availability from its owner and emits typed callbacks; it does not know about EQ or graph commands.
- The independent preset-label change (merged and CI verified, [PR #236](https://github.com/wgabel/orbit2/pull/236)) removes the visible word “Preset” and duplicate category icon centrally from `NodePresetSelector` for all eligible nodes, while retaining the accessible name, existing preset selection and management behavior. Do not hide labels separately in individual node CSS.
- Use one shared node layout with the existing standard width as default. If compact controls cannot retain practical target sizes and a usable rail, add a tokenized `Wide` presentation variant alongside `Standard` in the shared frame/geometry policy. Select the variant through presentation metadata rather than a node-type CSS override or new domain node. No duplicate renderer, runtime model, or user-facing width setting is required. Measure real frame bounds and port anchors after layout changes; preserve root/nested and folded/expanded behavior.

**Multiband EQ application**

The expanded order is the shared header and label-free preset selector, interactive configured-response plot, one-row item toolbar, compact filter-type selector, then three alternating bordered parameter blocks: F (Frequency, Hz), G (Gain, dB), and Q (Quality factor; controls bandwidth). Retain the filter type even though it was omitted from the visual mockup. Keep the three sliders and exact numeric inputs, with narrower fields that can still display valid values without shifting geometry. Use existing display-scale metadata for F and existing parameter bounds; do not derive slider values from the picture. Keep the existing six filter types and disable gain editing where it is inapplicable.

Remove the permanent configured-gain/sample-rate caption and band-count/instruction row. Put explanations in existing help rather than permanent text. Preserve the labelled axes, configured-response semantics, direct point editing and cancellation. Avoid redundant plot controls; keep meaningful analysis functionality available through its existing shared entry point.

The owner requests only audio input and audio output for this EQ. S3d implements that in the [EQ contract](../audio/effects.md#multiband-eq-phase-6121) itself, not by hiding connectable sockets. All eight band slots and editable frequency/gain/Q base parameters remain. The existing [expandable-node contract](expandable-nodes.md) still renders all real ports in either state. No unrelated node loses modulation. No migration is introduced for older modulation-port patches, per the POC policy. Current compiled response and live base-value editing are verified separately.

Previous/next traverse enabled slots in stable order, not frequency order. Add uses the existing available-slot command and selects the new point; remove disables the selected slot using its existing command and selects an adjacent enabled point, or leaves an empty state. Empty state keeps add available; disable navigation/removal and parameter editing without a selected band. At eight enabled slots, disable add. Selecting a point updates the toolbar and editors without writing a graph command. Preserve the existing plot's atomic add/move/undo and pinch/Escape cancellation.

**Visual reference.** The owner-approved image shows Standard and Wide EQ variants, the one-row toolbar, alternating control backgrounds, narrow numeric fields and popup examples. It is an illustrative design aid, not a source of numerical values or filter behavior. The exact original image is lossless WebP (SHA-256 `fb8170138cc95d508e668c205f92f668db183f9b812496b6a051317bafd4076c`), prepared for `docs/editor/assets/eq-compact-design.webp`; its repository upload and relative Markdown image link are pending because binary transfer is unavailable through the current GitHub connector. After uploading, embed `![Owner-approved compact EQ design reference](assets/eq-compact-design.webp)` as a real Markdown image; this code span is an instruction, not a live asset link. Do not substitute a different image or treat the mockup's omission of the filter selector as a requirement.

**Implementation acceptance:** inspect existing owners and test selectors before edits. Verify exactly two public audio ports; one toolbar row at the chosen width; no visible preset label on any node; bounded add/remove/navigation and empty states; point selection/drag synchronization; all three sliders and direct numeric edits (including cut/notch applicability); full-name help on desktop and touch without gesture conflicts; alternating bordered blocks in both themes; no width/height jitter from values or overflow; correct measured cable anchors after fold/expand and at varied zoom. Retain normal undo/redo and live base-control behavior, with no DSP recompilation for selection, help or width. Update focused browser and graph-contract coverage, including fixtures or tests that previously connected EQ modulation ports. Run the required build and CI; do not claim implementation from this design document.

#### Parameter editor contract

A parameter's immutable definition supplies its name, unit (Hz, ratio, dB, etc.), minimum, maximum, modulation scale and capability. The parameter instance supplies its editable base value. A range slider and number box edit that same value; on first focus the number is selected for immediate replacement, while subsequent clicks can position the caret; invalid, non-finite or out-of-range input stays in the field with an explanatory message beneath it and is not committed to the graph. Slider display scaling is independent of DSP modulation semantics.

Modulation adds two read-only visual values to the editor:

- A colored interval on the rail displays the predicted effective-value range; it is computed from the known modulation bounds and routing amounts, not from an animation timer. Unknown bounds are displayed as unknown.
- A moving marker and numeric live readout display the actual effective value sampled from the processing engine. The base thumb and numeric input stay stable.

For example, a frequency base of 440 Hz with a sine LFO at ±100 Hz displays a 340–540 Hz band, while the live marker follows the DSP frequency. Where modulation exceeds the editable base limits, the rail is clipped and the full effective bounds and current value remain visible in text.

Live telemetry is a passive, display-rate snapshot (around 20–30 Hz initially, batched per graph when scaled up), not an application event for every sample. The planned [expansion-gated telemetry contract](expandable-nodes.md) limits node-local live readings to expanded consumers and explicitly pinned applicable folded properties; unpinned folded editors show editable base values without periodic telemetry rendering. Audio processing never waits for the UI. Do not persist telemetry or write it back to editable parameter values. A stopped or unavailable processor has no live marker.

**Stable modulation readouts.** The shared parameter slider renders Modulation and Live in fixed shrinkable columns, with each label above its single-line value. The predicted range receives more width than the instantaneous value. Tabular digits, non-wrapping text and constrained grid tracks prevent changing telemetry precision or magnitude from changing the node height or width; exceptional long values ellipsize with the full text retained in a tooltip and accessible readout. Unknown and stopped values occupy the same slots, and live outputs do not announce each telemetry update. Browser regression tests measure actual readout and node height with variable-length values and changing live telemetry.

**Frequency display scale (implemented).** `ParameterDefinition.DisplayScale` is optional immutable metadata, validated by `Parameter`; absent metadata preserves the original linear rail. A display scale contains strictly increasing positive physical values and normalized positions, from 0 to 1, spanning the parameter's physical bounds. Consecutive anchors define logarithmic segments (two anchors provide a conventional logarithmic rail). `ParameterSliderScale` in Orbit.Presentation provides forward and inverse mappings. `ParameterSlider` uses normalized native range input for non-linear scales, translates edits to physical values before validation/commands, and maps the base thumb, predicted interval endpoints and effective marker through the same forward mapping. Numeric edits remain exact; newly dragged values are rounded to six significant digits for readable precision. The normalized range provides the physical value through accessible value text. Marker percentages are clamped at rail limits, not written back to model or DSP. The oscillator's anchors are (0%, 0.01 Hz), (20%, 40 Hz), (85%, 1,000 Hz), (100%, 20,000 Hz), preserving the full range while assigning 65% of travel to the most-used musical band. Parametric EQ Frequency and Filter Cutoff (all four modes; [PR #228](https://github.com/wgabel/orbit2/pull/228), in review) share a display-only rail with anchors (0%, 20 Hz), (15%, 40 Hz), (85%, 1,000 Hz), (100%, 20,000 Hz). This reserves 85% of travel for frequencies up to 1 kHz without changing the existing base limits. `ParameterScale.Linear` still specifies additive Hz modulation and does not change; display metadata is excluded from DSP topology comparison and is not serialized in patches or presets. No node-specific UI is required.

~~~mermaid
flowchart TD
    R[Normalized slider position] -->|Inverse display scale| V[Physical base value]
    V --> D[DSP modulation in physical units]
    V --> M[Shared forward display scale]
    D --> E[Effective value]
    E --> M
    B[Predicted physical bounds] --> M
    M --> T[Thumb, band and marker]
~~~

The shared ParameterSlider is implemented in the editable node frames. The graph editor supports live base-value edits and effective modulation meters for reachable connected parameters. `GraphModulationRangeEstimator` calculates conservative parameter intervals from the committed snapshot using optional signal-bound rules on the registered DSP emitters. The weighted inputs are summed and clamped to parameter limits; unknown bounds propagate rather than inventing a range. `FaustNodeContext` inserts a passive meter after the effective value clamp, and the playback service maps its stable name to a parameter address. `GraphPlaybackControls` polls the service at 25 Hz; the workspace accepts only the matching graph revision and passes display data to the shared node frames. The base thumb is independent of the marker. Disconnected nodes can show predicted bounds but have no live sample.

Phase 4 implements the shared canvas, node frames, typed ports and connection renderer; Phase 5 reuses them for nested canvases.
