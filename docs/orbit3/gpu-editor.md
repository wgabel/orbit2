# GPU editor prototype

O3-09a isolates visual performance from audio and command processing. TypeScript strict mode, PixiJS 8 WebGL and Vite. Run from orbit3/editor with npm install and npm run dev; npm run build produces a relative-URL static bundle. This is a standalone diagnostic, not yet the application's Svelte shell or a musical editor. The owner has authorized direct beta publication to the existing GitHub Pages site.

## Rendering and ownership

The synthetic model owns deterministic grid coordinates and edge endpoints; the scene owns Pixi display objects and releases them on workload replacement. Shared white textures remain renderer-owned. Static node backgrounds and cable geometry are created once. Rectangular sprite bodies and bars share a texture, cables are grouped in bounded 32-edge graphics batches. Camera pan and wheel zoom change a root transform; camera/resize invalidation recalculates node and conservative edge-batch visibility. Offscreen indicators receive no telemetry updates. No node layout or cable geometry rebuild on animation. One requestAnimationFrame loop updates visible bars at approximately 30 Hz; static scene is rendered only when dirty or measuring. During a five-second benchmark render each display tick to measure frame intervals; CPU time covers synchronous update and render submission, not GPU completion. Timing storage is bounded, percentile sorting happens after the run. Renderer uses resolution 1 CSS pixel per physical buffer pixel; record device and viewport when interpreting results. Pan/zoom remains interactive during measurement. Fit makes all nodes visible, deliberately keeps controls at low zoom to exercise full stress workload.

Static workload: 1000 nodes, 2000 cables. Dynamic workload: 500 nodes, 1000 cables, 2000 animated bars. These are synthetic visual graphs, not validated audio patches. CI smoke test builds, loads WebGL using Chromium software rendering, switches workloads and checks measurement results. Its timings are diagnostics, not GPU hardware targets. PRs produce a static build artifact; verified relevant beta merges publish to Pages. Direct and transitive dependencies are locked via package-lock.json.

## Remaining work

Physical desktop/mobile frame measurements, text/label caching and detail levels, pinch zoom, node manipulation, telemetry delivery and actual engine integration remain separate steps. No audio, labels, keyboard control editing or full editor UX in this slice. Compare static/dynamic workloads at fit and close zoom; report frame p95/max and CPU p95 plus visible controls. Add gesture and actual-control tests before declaring O3-09 complete. Do not equate synthetic FPS with Harbour Lights performance.

## First verified prototype and device diagnostics

PR #293 merged after passing run 47222993813: Chromium software WebGL, dynamic 500-node fit workload, 89 measured intervals, 17.68 FPS, p95 frame interval 83.4 ms, maximum 133.3 ms, p95 synchronous CPU update/submission 3.3 ms and maximum 5.5 ms. Software rendering and headless scheduling are not hardware results. Initial build artifact: https://github.com/wgabel/orbit2/actions/runs/47222993813/artifacts/15782604606 .

O3-09b adds camera-only one-contact pan, anchored two-contact pinch, wheel zoom and 100% zoom, coalescing changes to scene visibility and transforms once per scheduled frame. The camera has no musical state; pointer movement does not rebuild geometry or allocate per-node objects. Capture cancellation/loss releases contacts; the remaining finger pans without jumping. Simulated control identity remains stable as nodes enter/leave view. Report includes workload, frame and CPU intervals, minimum/maximum visible nodes and controls, zoom range, viewport, device pixel ratio, rendering resolution and user agent. Background-tab interruptions invalidate the run. Copy report uses the clipboard when available and exposes selectable JSON otherwise. Tests cover camera math and browser fit/close zoom and report fields. Physical touch/device measurements and label performance remain unverified.

### Device testing without changing GitHub Pages

Download the verified editor build artifact from the PR's Actions run, extract it on a computer and serve its directory (the directory containing index.html) on the local network, e.g. `python -m http.server 4173 --bind 0.0.0.0`. Open http://<computer-LAN-IP>:4173/ on a phone on the same trusted Wi-Fi. Alternatively from the source directory orbit3/editor, npm install, npm run build, npm run preview:lan. Use a trusted local network only; stop the server after testing. This local alternative does not change the published site. Use Fit and 100% separately for static and dynamic workloads; Measure 5 s then Copy report. A gesture run can deliberately pan/pinch during measurement; min/max visible counts make workload changes explicit. The initial Android fit benchmark is recorded below; additional hardware verification remains outstanding. CI uses the lockfile captured from an actual npm install and npm ci.

## WebGL versus WebGPU (O3-09b.1)

The prototype has an explicit renderer selector, with WebGL retained as the initial default. Both modes use the same scene, resolution, workloads, scheduler, and camera code. Backend switching reloads the diagnostic page with the selected workload and starts at fit, preventing shared renderer resources or stale measurements. Reports contain requestedRenderer, renderer (actual Pixi RendererType), fallbackReason, webgpuExposed and secureContext. Missing WebGPU or failed initialization falls back to WebGL; a fallback must never be treated as a WebGPU benchmark. The status shows the actual renderer. CI tests both the forced-unavailable case and a normal WebGPU request; software CI may only exercise fallback. Native GPU performance is not established by these tests. WebGPU requires a secure context: use HTTPS deployment or localhost, not an ordinary HTTP LAN address on Android. The lockfile captured from the CI installation is committed; CI now uses npm ci. Compare fit and 100% runs on the same hardware, with matching resolution, workload and visibility, before deciding the default. Do not select WebGPU merely because the API is present.

## Verified selector and HTTPS publication

PR #294 merged after run 47226487179 passed all five tests. Normal CI WebGPU request selected WebGL, so no successful WebGPU rendering or hardware comparison is established. Dynamic fit software-WebGL result: 69 frame intervals, 13.8465 FPS, p95 frame interval 133.3 ms, maximum 316.6 ms, p95 synchronous CPU time 1.7 ms, maximum 4.2 ms. Artifact: https://github.com/wgabel/orbit2/actions/runs/47226487179/artifacts/15784182018 .

Owner-approved publication replaces the prior Orbit 2 website at https://wgabel.github.io/orbit2/ with the Orbit 3 editor prototype. Source on main is unchanged. No combined site or archived Orbit 2 build is needed. The existing CI checks the PR, then a path-filtered beta push rebuilds and tests the merged web inputs, uploads the exact verified distribution as a Pages artifact and deploys with Pages-specific permissions. Docs-only pushes do not publish; manual dispatch on beta can rebuild and publish. The deploy job serializes with the legacy Pages workflow, rejects superseded web inputs and checks the public HTTPS orbit3-build.json marker against its commit. If repository environment rules restrict deployment to main, the repository owner must explicitly permit orbit3-beta in the github-pages environment. Do not bypass these settings. A future legacy main deployment can replace the website again; this is intentional until main is retired or its publication policy is changed by the owner. Initial publication verified: Actions run 47229283367, deploy job 144894443247, completed successfully including the live HTTPS identity check after the owner updated the environment branch permissions.


## Android physical-device renderer baseline — 2026-12-04

Four valid owner-supplied five-second reports from the deployed prototype. Same Chrome 158 Android browser, viewport 411 × 594 CSS pixels, DPR 2.625, renderer resolution 1, fixed fit zoom 0.08123425692695214. Secure context and WebGPU API exposed in all trials; requested renderer matched actual renderer with no fallback. All nodes remained visible, and the dynamic case kept exactly 2,000 animated controls visible. Static: 1,000 nodes, 2,000 cables, zero animated controls. Dynamic: 500 nodes, 1,000 cables. No audio or live engine telemetry.

| Actual renderer | Workload | Frame intervals | FPS | Frame p95 ms | Frame max ms | CPU p95 ms | CPU max ms |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| WebGL | Static | 389 | 77.5472 | 16.6 | 27.8 | 3.0 | 6.2 |
| WebGL | Dynamic | 390 | 77.8972 | 16.6 | 27.8 | 5.7 | 17.3 |
| WebGPU | Static | 389 | 77.7036 | 16.6 | 27.7 | 4.3 | 7.1 |
| WebGPU | Dynamic | 390 | 77.9844 | 16.6 | 27.7 | 6.5 | 13.3 |

Decision: retain WebGL as provisional default, keep selectable WebGPU. Both meet initial 60 FPS and 16.7 ms p95 frame interval targets for this workload; neither meets the aspirational 5 ms dynamic p95 CPU target. WebGL synchronous CPU p95 is 30.2% lower for static and 12.3% lower for dynamic than WebGPU; WebGPU has a lower observed dynamic maximum CPU duration. CPU metric measures synchronous update/submission, not total CPU load, GPU completion or audio headroom. Single short runs are insufficient to establish a universal renderer winner or sustained performance. Browser/device refresh policy is not measured. Fit at low zoom and resolution 1 is not native-DPR detailed rendering; these results do not prove full editor performance.

Next: validate cached labels and zoom-dependent detail, realistic visible controls at close zoom, native-DPR cost, gesture response and repeated sustained runs; compare Windows when practical. Keep the synthetic workload as a baseline and repeat backend comparisons under representative workload before a final cross-platform default decision.


## Adaptive detail prototype (O3-09b.3a)

Stress mode remains the comparable all-indicator workload (same node/cable counts, animation and 1× default resolution; controls now grouped under a child container). Adaptive mode keeps body geometry and ports at overview zoom (<0.35), shows bars from 0.35, and shows node titles and four percentage labels per visible node from 0.8. Thresholds are provisional CSS zoom values, not final UX decisions. Offscreen nodes and hidden controls receive no animation or label updates. A scene-owned shared canvas glyph atlas is rasterized once; fixed-width labels use preallocated sprites referencing the atlas texture. Changed characters swap texture frames at 10 Hz; unchanged labels are skipped, percent strings are precomputed, and only visible dynamic labels update. All atlas resources are released after scene display objects. Static labels do not receive periodic updates. Geometry and audio state remain separate. Camera changes invalidate culling and refresh newly visible numeric snapshots. Native resolution is a separate option; autoDensity preserves CSS coordinate space while allocating a DPR-scaled backing surface. Report detail mode, resolution mode and visible label counts alongside existing metrics. Renderer/detail/resolution changes reload a fresh scene at fit with retained workload. Benchmark adaptive fit and 100% separately from stress: visible work differs deliberately. At DPR 2.625 native rendering has approximately 6.89 times as many backing pixels as resolution 1, not necessarily 6.89 times the cost. Synthetic values are percentages, not real parameter bindings. No connection labels, user-editable parameters or audio integration yet. CI covers fit, close zoom, static/dynamic scene replacement, numeric label counts and DPR 2 reporting; physical performance remains to be measured.


### Android adaptive detail and resolution checkpoint — 2026-12-04

PR #297 merged as d950290c2342ae70644612da67501c82b5242413. Push run 47295727758 passed verification, deployment and live HTTPS identity check.

Eight valid five-second owner-supplied reports. Actual and requested renderer WebGPU, no fallback, Chrome 158 Android, secure context, WebGPU exposed, viewport 411 × 550 CSS pixels, DPR 2.625. Resolution 1 or 2.625 as selected. Fit zoom 0.08123425692695214; close zoom 1. Counts and zoom constant within each run. Static workload: 1,000 nodes, 2,000 cables. Dynamic: 500 nodes, 1,000 cables. CPU time is synchronous update/submission, not GPU completion.

| Workload | Detail | Resolution | Zoom | Visible nodes | Animated controls | Labels | Frame intervals | FPS | Frame p95 ms | Frame max ms | CPU p95 ms | CPU max ms |
| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Static | Stress | 1 | Fit | 1000 | 0 | 0 | 390 | 77.8117 | 16.6 | 27.7 | 4.3 | 5.8 |
| Static | Stress | Native | Fit | 1000 | 0 | 0 | 390 | 77.9003 | 16.6 | 27.7 | 4.2 | 5.5 |
| Static | Adaptive | Native | Fit | 1000 | 0 | 0 | 389 | 77.8732 | 16.6 | 27.7 | 4.6 | 6.5 |
| Static | Adaptive | 1 | Fit | 1000 | 0 | 0 | 389 | 77.7876 | 16.6 | 27.8 | 4.0 | 5.7 |
| Static | Adaptive | 1 | 100% | 15 | 0 | 75 | 390 | 77.8117 | 16.6 | 27.7 | 2.8 | 6.8 |
| Static | Adaptive | Native | 100% | 15 | 0 | 75 | 388 | 77.4993 | 16.6 | 49.7 | 2.8 | 45.5 |
| Dynamic | Adaptive | Native | Fit | 500 | 0 | 0 | 390 | 77.8987 | 16.6 | 27.8 | 3.5 | 6.0 |
| Dynamic | Adaptive | Native | 100% | 15 | 60 | 75 | 389 | 77.6990 | 16.6 | 27.7 | 3.2 | 5.8 |

All runs met initial frame targets. Native resolution shows no material FPS loss in the paired static trials, but one native close-zoom trial experienced a 45.5 ms CPU spike and 49.7 ms frame interval. Adaptive mode eliminates visible animated controls at overview zoom and exposes 60 animated controls and 75 labels at close zoom in the dynamic run. No direct matched dynamic stress/native or adaptive 1/native comparison in this batch; do not infer a quantitative dynamic speedup from earlier tests with different viewport and build. Static labels are not dynamic telemetry. No energy, thermal, GPU completion, audio, long-duration or cross-platform measurements. Keep WebGL provisional default and native resolution selectable, not yet default. Proceed to interaction prototype; further matched dynamic and combined-engine measurements are useful at the next representative checkpoint.
