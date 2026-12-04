import { Application, RendererType } from "pixi.js";
import { Scene, type DetailMode } from "./scene";
import { Camera, CameraGesture } from "./camera";
import { FrameMeasurement } from "./measure";
import { createWorkload, type WorkloadKind } from "./workload";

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
  const measureButton = element<HTMLButtonElement>("measure");
  const stopButton = element<HTMLButtonElement>("stop");
  const copyButton = element<HTMLButtonElement>("copy");
  const report = element<HTMLTextAreaElement>("report");
  const params = new URLSearchParams(location.search);
  const requested = params.get("renderer") === "webgpu" ? "webgpu" : "webgl";
  selector.value = params.get("workload") === "dynamic" ? "dynamic" : "static";
  rendererSelector.value = requested;
  detailSelector.value = params.get("detail") === "adaptive" ? "adaptive" : "stress";
  resolutionSelector.value = params.get("resolution") === "native" ? "native" : "1";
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
    location.assign(url.href);
  }
  rendererSelector.addEventListener("change", reloadConfiguration);
  detailSelector.addEventListener("change", reloadConfiguration);
  resolutionSelector.addEventListener("change", reloadConfiguration);
  app.stop();
  viewport.appendChild(app.canvas);
  let scene = new Scene(createWorkload(selector.value as WorkloadKind), detailSelector.value as DetailMode);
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

  function summary(): string {
    const backend = renderer.toUpperCase() +
      (fallbackReason ? " (fallback from " + requested.toUpperCase() + ")" : "");
    return backend + " · " + scene.workload.positions.length + " nodes · " +
      scene.workload.edges.length + " cables · " +
      scene.visibleNodeCount + " visible · " +
      scene.visibleControlCount + " animated controls · " + scene.visibleLabelCount + " labels";
  }

  function invalidateCamera(): void {
    cameraDirty = true;
  }

  function fit(): void {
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
    rendererSelector.disabled = false;
    detailSelector.disabled = false;
    resolutionSelector.disabled = false;
    const details = {
      ...result,
      valid: reportValid,
      workload: selector.value,
      nodes: scene.workload.positions.length,
      cables: scene.workload.edges.length,
      minVisibleNodes: Number.isFinite(minVisible) ? minVisible : 0,
      maxVisibleNodes: maxVisible,
      minVisibleControls: Number.isFinite(minControls) ? minControls : 0,
      maxVisibleControls: maxControls,
      detail: scene.detail,
      minVisibleLabels: Number.isFinite(minLabels) ? minLabels : 0,
      maxVisibleLabels: maxLabels,
      resolutionMode: resolutionSelector.value,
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

  selector.addEventListener("change", () => {
    finish();
    app.stage.removeChild(scene.root);
    scene.destroy();
    scene = new Scene(createWorkload(selector.value as WorkloadKind), detailSelector.value as DetailMode);
    app.stage.addChild(scene.root);
    fit();
    lastTelemetry = -Infinity;
    lastLabels = -Infinity;
    lastStatus = -Infinity;
    delete status.dataset.measurement;
    copyButton.disabled = true;
    report.hidden = true;
    status.textContent = summary();
  });
  element<HTMLButtonElement>("fit").addEventListener("click", fit);
  element<HTMLButtonElement>("actual-size").addEventListener("click", () => {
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
    rendererSelector.disabled = true;
    detailSelector.disabled = true;
    resolutionSelector.disabled = true;
    delete status.dataset.measurement;
    status.textContent = "Measuring… " + summary();
  });
  stopButton.addEventListener("click", finish);

  app.canvas.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (gesture.down(event.pointerId, event.offsetX, event.offsetY)) {
      app.canvas.setPointerCapture(event.pointerId);
    }
  });
  app.canvas.addEventListener("pointermove", (event) => {
    if (gesture.move(event.pointerId, event.offsetX, event.offsetY)) {
      invalidateCamera();
    }
  });
  const release = (event: PointerEvent): void => gesture.up(event.pointerId);
  app.canvas.addEventListener("pointerup", release);
  app.canvas.addEventListener("pointercancel", release);
  app.canvas.addEventListener("lostpointercapture", release);
  app.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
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
    if (document.hidden) gesture.reset();
  });

  // One scheduler: no idle redraw of static geometry. Benchmark mode forces
  // a render per display tick; simulated telemetry remains limited to 30 Hz.
  function frame(timestamp: number): void {
    const start = performance.now();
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
