import { Application, RendererType } from "pixi.js";
import { Scene, type DetailMode, type EditTarget } from "./scene";
import { Camera, CameraGesture } from "./camera";
import { FrameMeasurement } from "./measure";
import { ConnectionController } from "./connection";
import { OverlayHost } from "./overlay";
import type { CableStyle } from "./routing";
import { createWorkload, type Workload, type WorkloadKind } from "./workload";
import { projectMusicalPatch } from "./musical-projection";
import type { NodeSpec, Patch } from "./musical-session";

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error("Missing element: " + id);
  return found as T;
}

async function start(): Promise<void> {
  const viewport = element<HTMLDivElement>("viewport");
  const status = element<HTMLOutputElement>("status");
  const selector = element<HTMLSelectElement>("workload");
  const rendererSelector = element<HTMLSelectElement>("renderer");
  const detailSelector = element<HTMLSelectElement>("detail");
  const resolutionSelector = element<HTMLSelectElement>("resolution");
  const cableStyleSelector = element<HTMLSelectElement>("cable-style");
  const measureButton = element<HTMLButtonElement>("measure");
  const stopButton = element<HTMLButtonElement>("stop");
  const copyButton = element<HTMLButtonElement>("copy");
  const report = element<HTMLTextAreaElement>("report");
  const editButton = element<HTMLButtonElement>("edit");
  const removeCableButton = element<HTMLButtonElement>("remove-cable");
  const openPreviewButton = element<HTMLButtonElement>("open-preview");
  const previewFile = element<HTMLInputElement>("preview-file");
  const params = new URLSearchParams(location.search);
  const requested = params.get("renderer") === "webgpu" ? "webgpu" : "webgl";
  const requestedWorkload = params.get("workload");
  selector.value = requestedWorkload === "dynamic" || requestedWorkload === "dynamic-single" ? requestedWorkload : "static";
  rendererSelector.value = requested;
  detailSelector.value = params.get("detail") === "adaptive" ? "adaptive" : "stress";
  resolutionSelector.value = params.get("resolution") === "native" ? "native" : "1";
  const requestedCableStyle = params.get("cables");
  cableStyleSelector.value = requestedCableStyle === "obstacle" || requestedCableStyle === "obstacle-trunks" ||
    requestedCableStyle === "orthogonal" ? requestedCableStyle : "bezier";
  const webgpuExposed = Boolean(Reflect.get(navigator, "gpu"));
  let fallbackReason: string | null = null;
  let app = new Application();
  const options = {
    background: 0x10151d,
    antialias: false,
    autoStart: false,
    resolution: resolutionSelector.value === "native" ? window.devicePixelRatio : 1,
    autoDensity: true,
    width: Math.max(1, viewport.clientWidth),
    height: Math.max(1, viewport.clientHeight),
  };
  if (requested === "webgpu" && !webgpuExposed) {
    fallbackReason = "WebGPU API unavailable in this browser or context";
  }
  try {
    await app.init({ ...options, preference: fallbackReason ? "webgl" : requested });
  } catch (error) {
    if (requested !== "webgpu" || fallbackReason) throw error;
    fallbackReason = "WebGPU initialization failed: " + String(error);
    // A renderer owns its GPU context and textures. Never reuse a partially
    // initialized application or transfer display objects across backends.
    if (app.renderer) app.destroy(true, { children: true });
    app = new Application();
    await app.init({ ...options, preference: "webgl" });
  }
  const renderer = app.renderer.type === RendererType.WEBGPU ? "webgpu" :
    app.renderer.type === RendererType.WEBGL ? "webgl" : "unknown";
  if (renderer !== requested && !fallbackReason) {
    fallbackReason = "Requested renderer unavailable; Pixi selected " + renderer;
  }
  status.dataset.renderer = renderer;
  status.dataset.requestedRenderer = requested;
  function reloadConfiguration(): void {
    // A fresh page isolates renderer resources and makes each trial start at fit.
    const url = new URL(location.href);
    url.searchParams.set("renderer", rendererSelector.value);
    url.searchParams.set("workload", selector.value);
    url.searchParams.set("detail", detailSelector.value);
    url.searchParams.set("resolution", resolutionSelector.value);
    url.searchParams.set("cables", cableStyleSelector.value);
    url.searchParams.set("edit", editButton.getAttribute("aria-pressed") === "true" ? "1" : "0");
    location.assign(url.href);
  }
  rendererSelector.addEventListener("change", reloadConfiguration);
  detailSelector.addEventListener("change", reloadConfiguration);
  resolutionSelector.addEventListener("change", reloadConfiguration);
  cableStyleSelector.addEventListener("change", reloadConfiguration);
  app.stop();
  viewport.appendChild(app.canvas);
  let scene = new Scene(createWorkload(selector.value as WorkloadKind), detailSelector.value as DetailMode,
    cableStyleSelector.value as CableStyle);
  app.stage.addChild(scene.root);
  let dirty = true;
  let measurement: FrameMeasurement | null = null;
  let measurementStart = 0;
  let lastTelemetry = -Infinity;
  let lastLabels = -Infinity;
  let nextFrame = 0;
  const camera = new Camera();
  const gesture = new CameraGesture(camera);
  let cameraDirty = true;
  let minVisible = Infinity;
  let maxVisible = 0;
  let minControls = Infinity;
  let maxControls = 0;
  let minLabels = Infinity;
  let maxLabels = 0;
  let minZoom = Infinity;
  let maxZoom = 0;
  let lastStatus = -Infinity;
  let reportValid = true;
  let editMode = params.get("edit") === "1";
  editButton.setAttribute("aria-pressed", String(editMode));
  let edit: { pointer: number; target: EditTarget; startX: number; startY: number;
    x: number; y: number; pending: boolean; ended: boolean; cancelled: boolean } | null = null;
  let editStart = scene.editCounters;
  let initialRouteBuildMs = editStart.routeBuildMs;
  let selectedCable: number | null = null;
  let pendingRemoval: number | null = null;
  let initialCableCount = scene.cableCount;
  const connection = new ConnectionController();
  const overlay = new OverlayHost(viewport);
  let destinationTap: { pointer: number; x: number; y: number; endpoint: { node: number; port: number } } | null = null;
  let queuedDestination: { node: number; port: number } | null = null;

  function syncConnection(): void {
    scene.setConnectionSource(connection.pending);
    const source = connection.pending;
    if (source) {
      const musical = scene.workload.musical?.[source.from];
      const name = musical ? `${musical.id}.${musical.outputs[source.fromPort ?? 0]}` : `NODE ${String(source.from + 1).padStart(4, "0")}`;
      overlay.show({ message: `Connecting from ${name} · choose an input`,
        actions: [{ label: "Cancel", invoke: cancelConnection }], dismiss: cancelConnection });
    } else overlay.hide();
    dirty = true;
  }

  function cancelConnection(): void {
    connection.cancel();
    queuedDestination = null;
    destinationTap = null;
    scene.clearPreview();
    syncConnection();
    status.dataset.lastEdit = JSON.stringify({ kind: "cable", action: "cancel", cancelled: true });
  }

  function selectCable(id: number | null): void {
    selectedCable = id;
    removeCableButton.disabled = id === null;
    if (id === null) scene.clearPreview();
    else scene.highlightCable(id);
    dirty = true;
  }

  removeCableButton.addEventListener("click", () => {
    if (!edit && selectedCable !== null) {
      pendingRemoval = selectedCable;
      removeCableButton.disabled = true;
    }
  });

  function cancelEdit(): void {
    if (!edit) return;
    edit.cancelled = true;
    edit.ended = true;
    edit.pending = true;
  }

  editButton.addEventListener("click", () => {
    cancelEdit();
    gesture.reset();
    editMode = !editMode;
    cancelConnection();
    selectCable(null);
    editButton.setAttribute("aria-pressed", String(editMode));
    if (editMode && !scene.workload.musical && detailSelector.value !== "adaptive") {
      detailSelector.value = "adaptive";
      reloadConfiguration();
    }
  });

  function summary(): string {
    const backend = renderer.toUpperCase() +
      (fallbackReason ? " (fallback from " + requested.toUpperCase() + ")" : "");
    return backend + (scene.workload.musical ? " · Local patch preview" : "") + " · " + scene.workload.positions.length + " nodes · " +
      scene.cableCount + " cables · " +
      scene.visibleNodeCount + " visible · " +
      scene.visibleControlCount + " animated controls · " + scene.visibleLabelCount + " labels" +
      (scene.routingStatus !== "inactive" ? " · routes " + scene.routingStatus + " · " + scene.unroutedCount + " unrouted" : "");
  }

  function invalidateCamera(): void {
    cameraDirty = true;
  }

  function fit(): void {
    destinationTap = null;
    cancelEdit();
    selectCable(null);
    camera.fit(viewport.clientWidth, viewport.clientHeight,
      scene.workload.width, scene.workload.height);
    invalidateCamera();
  }

  function finish(): void {
    if (!measurement) return;
    const result = measurement.finish();
    measurement = null;
    measureButton.disabled = false;
    stopButton.disabled = true;
    selector.disabled = false;
    openPreviewButton.disabled = false;
    rendererSelector.disabled = false;
    detailSelector.disabled = false;
    resolutionSelector.disabled = false;
    cableStyleSelector.disabled = false;
    const details = {
      ...result,
      valid: reportValid,
      workload: selector.value,
      nodes: scene.workload.positions.length,
      cables: scene.cableCount,
      initialCableCount,
      cableStyle: scene.cableStyle,
      initialRouteCount: scene.workload.edges.length,
      initialRouteBuildMs,
      routingStatus: scene.routingStatus,
      unroutedCables: scene.unroutedCount,
      parallelConflictLength: scene.parallelConflictLength,
      crossingGapCount: scene.bridgeCount,
      sharedTrunkCount: scene.trunkCount,
      sharedTrunkSavings: scene.trunkSavings,
      renderedTrunkSavings: scene.renderedTrunkSavings,
      searchedRoutes: scene.editCounters.searchedRoutes - editStart.searchedRoutes,
      reusedRoutes: scene.editCounters.reusedRoutes - editStart.reusedRoutes,
      workerRouteMs: scene.editCounters.workerRouteMs - editStart.workerRouteMs,
      totalSearchedRoutes: scene.editCounters.searchedRoutes,
      totalReusedRoutes: scene.editCounters.reusedRoutes,
      totalWorkerRouteMs: scene.editCounters.workerRouteMs,
      totalRouteBuildMs: scene.editCounters.routeBuildMs,
      routeBuildCount: scene.editCounters.routeBuildCount - editStart.routeBuildCount,
      routeBuildMs: scene.editCounters.routeBuildMs - editStart.routeBuildMs,
      topologyUpdates: scene.editCounters.topologyUpdates - editStart.topologyUpdates,
      cablePreviewUpdates: scene.editCounters.cablePreviewUpdates - editStart.cablePreviewUpdates,
      minVisibleNodes: Number.isFinite(minVisible) ? minVisible : 0,
      maxVisibleNodes: maxVisible,
      minVisibleControls: Number.isFinite(minControls) ? minControls : 0,
      maxVisibleControls: maxControls,
      detail: scene.detail,
      minVisibleLabels: Number.isFinite(minLabels) ? minLabels : 0,
      maxVisibleLabels: maxLabels,
      resolutionMode: resolutionSelector.value,
      editMode,
      nodeUpdates: scene.editCounters.nodeUpdates - editStart.nodeUpdates,
      controlUpdates: scene.editCounters.controlUpdates - editStart.controlUpdates,
      rebuiltCableBatches: scene.editCounters.rebuiltCableBatches - editStart.rebuiltCableBatches,
      minZoom: Number.isFinite(minZoom) ? minZoom : camera.scale,
      maxZoom,
      viewportWidth: viewport.clientWidth,
      viewportHeight: viewport.clientHeight,
      devicePixelRatio: window.devicePixelRatio,
      renderResolution: app.renderer.resolution,
      renderer,
      requestedRenderer: requested,
      fallbackReason,
      webgpuExposed,
      secureContext: window.isSecureContext,
      userAgent: navigator.userAgent,
    };
    status.dataset.measurement = JSON.stringify(details);
    report.value = JSON.stringify(details, null, 2);
    copyButton.disabled = false;
    status.textContent = (reportValid ? "" : "Interrupted: ") + summary() + " | " +
      result.fps.toFixed(1) + " FPS · p95 frame " +
      result.p95FrameMs.toFixed(2) + " ms · max " +
      result.maxFrameMs.toFixed(2) + " ms · p95 CPU " +
      result.p95CpuMs.toFixed(2) + " ms";
  }

  function replaceScene(workload: Workload): void {
    finish();
    edit = null;
    pendingRemoval = null;
    cancelConnection();
    selectCable(null);
    gesture.reset();
    delete status.dataset.lastEdit;
    app.stage.removeChild(scene.root);
    scene.destroy();
    scene = new Scene(workload, workload.musical ? "adaptive" : detailSelector.value as DetailMode,
      cableStyleSelector.value as CableStyle);
    editButton.disabled = false;
    initialRouteBuildMs = scene.editCounters.routeBuildMs;
    app.stage.addChild(scene.root);
    fit();
    lastTelemetry = -Infinity;
    lastLabels = -Infinity;
    lastStatus = -Infinity;
    delete status.dataset.measurement;
    copyButton.disabled = true;
    report.hidden = true;
    status.textContent = summary();
  }
  selector.addEventListener("change", () => replaceScene(createWorkload(selector.value as WorkloadKind)));
  openPreviewButton.addEventListener("click", () => previewFile.click());
  previewFile.addEventListener("change", async () => {
    const file = previewFile.files?.[0];
    previewFile.value = "";
    if (!file) return;
    try {
      const document = JSON.parse(await file.text()) as { catalog: readonly NodeSpec[]; patch: Patch };
      const workload = projectMusicalPatch(document.patch, document.catalog);
      replaceScene(workload);
    } catch (error) {
      overlay.show({ message: "Cannot open patch preview: " + String(error),
        actions: [{ label: "Close", invoke: () => overlay.hide() }], dismiss: () => overlay.hide() });
    }
  });
  element<HTMLButtonElement>("fit").addEventListener("click", fit);
  element<HTMLButtonElement>("actual-size").addEventListener("click", () => {
    destinationTap = null;
    cancelEdit();
    selectCable(null);
    camera.zoom(viewport.clientWidth / 2, viewport.clientHeight / 2,
      viewport.clientWidth / 2, viewport.clientHeight / 2, 1 / camera.scale);
    invalidateCamera();
  });
  copyButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(report.value);
      copyButton.textContent = "Copied";
    } catch {
      report.hidden = false;
      report.select();
    }
  });
  measureButton.addEventListener("click", () => {
    measurement = new FrameMeasurement();
    editStart = scene.editCounters;
    initialCableCount = scene.cableCount;
    measurementStart = performance.now();
    minVisible = minControls = minLabels = minZoom = Infinity;
    maxVisible = maxControls = maxLabels = maxZoom = 0;
    reportValid = !document.hidden;
    report.hidden = true;
    copyButton.disabled = true;
    copyButton.textContent = "Copy report";
    measureButton.disabled = true;
    stopButton.disabled = false;
    selector.disabled = true;
    openPreviewButton.disabled = true;
    rendererSelector.disabled = true;
    detailSelector.disabled = true;
    resolutionSelector.disabled = true;
    cableStyleSelector.disabled = true;
    delete status.dataset.measurement;
    status.textContent = "Measuring… " + summary();
  });
  stopButton.addEventListener("click", finish);

  app.canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0 || edit || pendingRemoval !== null) return;
    if (connection.pending) {
      // A pending operation does not capture navigation. A single stationary
      // contact may choose a destination; a second contact invalidates the tap.
      if (gesture.active) destinationTap = null;
      else if (!cameraDirty) {
        const node = scene.inputAt((event.offsetX - camera.x) / camera.scale,
          (event.offsetY - camera.y) / camera.scale);
        destinationTap = node === null ? null : { pointer: event.pointerId,
          x: event.offsetX, y: event.offsetY, endpoint: node };
      }
      if (gesture.down(event.pointerId, event.offsetX, event.offsetY)) app.canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (editMode && !gesture.active && !cameraDirty) {
      const x = (event.offsetX - camera.x) / camera.scale;
      const y = (event.offsetY - camera.y) / camera.scale;
      const target = scene.hitEdit(x, y);
      if (target) {
        selectCable(null);
        if (target.kind === "cable") scene.setConnectionSource(target);
        edit = { pointer: event.pointerId, target, startX: x, startY: y,
          x, y, pending: target.kind !== "node", ended: false, cancelled: false };
        app.canvas.setPointerCapture(event.pointerId);
        return;
      }
    }
    if (gesture.down(event.pointerId, event.offsetX, event.offsetY)) {
      app.canvas.setPointerCapture(event.pointerId);
    }
  });
  app.canvas.addEventListener("pointermove", (event) => {
    if (edit) {
      if (edit.pointer === event.pointerId && !edit.ended) {
        edit.x = (event.offsetX - camera.x) / camera.scale;
        edit.y = (event.offsetY - camera.y) / camera.scale;
        edit.pending = true;
      }
      return;
    }
    if (destinationTap?.pointer === event.pointerId &&
        Math.hypot(event.offsetX - destinationTap.x, event.offsetY - destinationTap.y) >= 6) destinationTap = null;
    if (gesture.move(event.pointerId, event.offsetX, event.offsetY)) {
      invalidateCamera();
    }
  });
  const release = (event: PointerEvent): void => {
    if (destinationTap?.pointer === event.pointerId) {
      if (event.type === "pointerup" && Math.hypot(event.offsetX - destinationTap.x,
          event.offsetY - destinationTap.y) < 6) queuedDestination = destinationTap.endpoint;
      destinationTap = null;
    }
    if (edit?.pointer === event.pointerId && !edit.ended) {
      if (event.type === "pointerup") {
        edit.x = (event.offsetX - camera.x) / camera.scale;
        edit.y = (event.offsetY - camera.y) / camera.scale;
        edit.pending = true;
        edit.ended = true;
      } else cancelEdit();
    }
    gesture.up(event.pointerId);
  };
  app.canvas.addEventListener("pointerup", release);
  app.canvas.addEventListener("pointercancel", release);
  app.canvas.addEventListener("lostpointercapture", release);
  app.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    if (edit) return;
    destinationTap = null;
    const x = event.offsetX;
    const y = event.offsetY;
    camera.zoom(x, y, x, y, Math.exp(-event.deltaY * 0.001));
    invalidateCamera();
  }, { passive: false });

  const resize = new ResizeObserver(() => {
    app.renderer.resize(Math.max(1, viewport.clientWidth), Math.max(1, viewport.clientHeight));
    invalidateCamera();
  });
  resize.observe(viewport);
  fit();
  document.addEventListener("visibilitychange", () => {
    if (document.hidden && measurement) {
      reportValid = false;
      finish();
    }
    if (document.hidden) {
      gesture.reset();
      destinationTap = null;
      cancelEdit();
    }
  });

  // One scheduler: no idle redraw of static geometry. Benchmark mode forces
  // a render per display tick; simulated telemetry remains limited to 30 Hz.
  function frame(timestamp: number): void {
    const start = performance.now();
    if (queuedDestination !== null) {
      const to = queuedDestination;
      queuedDestination = null;
      const result = connection.complete(to.node, (source, destination, port) => scene.connectCable(source.from, destination, source.existing, source.fromPort ?? 0, port), to.port);
      if (result) {
        selectCable(result.id);
        cameraDirty = true;
        syncConnection();
        status.dataset.lastEdit = JSON.stringify({ kind: "cable", action: result.source.existing === null ? "connect" : "reconnect",
          id: result.id, from: result.source.from, to: to.node, fromPort: result.source.fromPort ?? 0, toPort: to.port, cancelled: false });
      }
    }
    if (pendingRemoval !== null) {
      const id = pendingRemoval;
      pendingRemoval = null;
      if (scene.removeCable(id)) {
        cameraDirty = true;
        status.dataset.lastEdit = JSON.stringify({ kind: "cable", action: "remove", id });
      }
      selectCable(null);
    }
    if (edit?.pending) {
      const current = edit;
      const target = current.target;
      let changed: boolean;
      let value: number | null = null;
      let x = 0, y = 0;
      let cableResult: { kind: "cable"; action: string; id: number | null; from: number; to: number | null; fromPort: number; toPort: number | null; cancelled: boolean } | null = null;
      if (target.kind === "node") {
        x = target.x + (current.cancelled ? 0 : current.x - current.startX);
        y = target.y + (current.cancelled ? 0 : current.y - current.startY);
        changed = scene.moveNode(target.node, x, y);
        if (changed) cameraDirty = true;
        if (current.ended && scene.routingStatus === "pending") scene.commitLayout();
      } else if (target.kind === "control") {
        value = current.cancelled ? target.value : scene.controlAt(target.node, current.x);
        changed = scene.setControl(target.node, target.row, value);
      } else {
        changed = true;
        if (!current.ended) {
          scene.previewCable(target.from, current.x, current.y, target.fromPort ?? 0);
        } else {
          const tap = Math.hypot(current.x - current.startX, current.y - current.startY) * camera.scale < 6;
          const to = current.cancelled || tap ? null : scene.inputAt(current.x, current.y);
          let id: number | null = null;
          let action = "cancel";
          if (!current.cancelled && tap && target.existing !== null) {
            id = target.existing;
            action = "select";
          } else if (!current.cancelled) {
            connection.begin(target);
            const result = to === null ? null : connection.complete(to.node,
              (source, destination, port) => scene.connectCable(source.from, destination, source.existing, source.fromPort ?? 0, port), to.port);
            if (result) {
              id = result.id;
              action = target.existing === null ? "connect" : "reconnect";
              cameraDirty = true;
            } else action = "pending";
          }
          selectCable(id);
          syncConnection();
          cableResult = { kind: "cable", action, id, from: target.from, to: to?.node ?? null,
            fromPort: target.fromPort ?? 0, toPort: to?.port ?? null, cancelled: action === "cancel" };
        }
      }
      if (changed) dirty = true;
      current.pending = false;
      if (current.ended) {
        status.dataset.lastEdit = JSON.stringify(cableResult ?? (target.kind === "node" ?
          { kind: target.kind, node: target.node, x, y, cancelled: current.cancelled } :
          { kind: target.kind, node: target.node, row: target.kind === "control" ? target.row : null, value, cancelled: current.cancelled }));
        edit = null;
      }
    }
    if (scene.applyRouteUpdates()) {
      cameraDirty = true;
      if (selectedCable !== null && !edit) scene.highlightCable(selectedCable);
    }
    const routeStatus = scene.routingStatus;
    if (status.dataset.routing !== routeStatus) {
      status.dataset.routing = routeStatus;
      if (!measurement && !status.dataset.measurement) status.textContent = summary();
    }
    if (cameraDirty) {
      scene.root.position.set(camera.x, camera.y);
      scene.root.scale.set(camera.scale);
      scene.updateVisibility(viewport.clientWidth, viewport.clientHeight);
      cameraDirty = false;
      lastLabels = -Infinity;
      dirty = true;
    }
    if (!status.dataset.ready) {
      status.dataset.ready = "true";
      status.textContent = summary();
    }
    if (scene.visibleControlCount > 0 && timestamp - lastTelemetry >= 1000 / 30 - 0.5) {
      scene.updateIndicators(timestamp / 1000);
      lastTelemetry = timestamp;
      dirty = true;
    }
    if (scene.visibleLabelCount > 0 && timestamp - lastLabels >= 100) {
      if (scene.updateLabels()) dirty = true;
      lastLabels = timestamp;
    }
    if (dirty || measurement) {
      app.render();
      dirty = false;
      if (measurement) {
        measurement.record(timestamp, performance.now() - start);
        minVisible = Math.min(minVisible, scene.visibleNodeCount);
        maxVisible = Math.max(maxVisible, scene.visibleNodeCount);
        minControls = Math.min(minControls, scene.visibleControlCount);
        maxControls = Math.max(maxControls, scene.visibleControlCount);
        minLabels = Math.min(minLabels, scene.visibleLabelCount);
        maxLabels = Math.max(maxLabels, scene.visibleLabelCount);
        minZoom = Math.min(minZoom, camera.scale);
        maxZoom = Math.max(maxZoom, camera.scale);
      }
    }
    if (measurement && timestamp - measurementStart >= 5000) finish();
    if (!measurement && !status.dataset.measurement && timestamp - lastStatus >= 1000) {
      status.textContent = summary();
      lastStatus = timestamp;
    }
    nextFrame = requestAnimationFrame(frame);
  }
  nextFrame = requestAnimationFrame(frame);
  window.addEventListener("pagehide", (event) => {
    if (event.persisted) return;
    cancelAnimationFrame(nextFrame);
    resize.disconnect();
    overlay.destroy();
    app.stage.removeChild(scene.root);
    scene.destroy();
    app.destroy(true, { children: true });
  }, { once: true });
}

void start().catch((error: unknown) => {
  const status = element<HTMLOutputElement>("status");
  status.textContent = "GPU initialization failed: " + String(error);
  status.dataset.error = "true";
  console.error(error);
});
