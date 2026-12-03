import { Application } from "pixi.js";
import { Scene } from "./scene";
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
  const measureButton = element<HTMLButtonElement>("measure");
  const stopButton = element<HTMLButtonElement>("stop");
  const app = new Application();
  await app.init({
    preference: "webgl",
    background: 0x10151d,
    antialias: false,
    autoStart: false,
    resolution: 1,
    width: Math.max(1, viewport.clientWidth),
    height: Math.max(1, viewport.clientHeight),
  });
  app.stop();
  viewport.appendChild(app.canvas);
  let scene = new Scene(createWorkload("static"));
  app.stage.addChild(scene.root);
  let dirty = true;
  let measurement: FrameMeasurement | null = null;
  let measurementStart = 0;
  let lastTelemetry = -Infinity;
  let nextFrame = 0;
  let pointer: number | null = null;
  let lastX = 0;
  let lastY = 0;

  function summary(): string {
    return scene.workload.positions.length + " nodes · " +
      scene.workload.edges.length + " cables · " +
      scene.visibleNodeCount + " visible · " +
      scene.visibleControlCount + " animated controls";
  }

  function invalidateCamera(): void {
    scene.updateVisibility(viewport.clientWidth, viewport.clientHeight);
    dirty = true;
  }

  function fit(): void {
    const { width, height } = scene.workload;
    const scale = Math.max(0.01, Math.min(1,
      (viewport.clientWidth - 24) / width,
      (viewport.clientHeight - 24) / height));
    scene.root.scale.set(scale);
    scene.root.position.set(
      (viewport.clientWidth - width * scale) / 2,
      (viewport.clientHeight - height * scale) / 2,
    );
    invalidateCamera();
  }

  function finish(): void {
    if (!measurement) return;
    const result = measurement.finish();
    measurement = null;
    measureButton.disabled = false;
    stopButton.disabled = true;
    selector.disabled = false;
    status.dataset.measurement = JSON.stringify(result);
    status.textContent = summary() + " | " +
      result.fps.toFixed(1) + " FPS · p95 frame " +
      result.p95FrameMs.toFixed(2) + " ms · max " +
      result.maxFrameMs.toFixed(2) + " ms · p95 CPU " +
      result.p95CpuMs.toFixed(2) + " ms";
  }

  selector.addEventListener("change", () => {
    finish();
    app.stage.removeChild(scene.root);
    scene.destroy();
    scene = new Scene(createWorkload(selector.value as WorkloadKind));
    app.stage.addChild(scene.root);
    fit();
    lastTelemetry = -Infinity;
    delete status.dataset.measurement;
    status.textContent = summary();
  });
  element<HTMLButtonElement>("fit").addEventListener("click", fit);
  measureButton.addEventListener("click", () => {
    measurement = new FrameMeasurement();
    measurementStart = performance.now();
    measureButton.disabled = true;
    stopButton.disabled = false;
    selector.disabled = true;
    delete status.dataset.measurement;
    status.textContent = "Measuring… " + summary();
  });
  stopButton.addEventListener("click", finish);

  app.canvas.addEventListener("pointerdown", (event) => {
    if (pointer !== null || event.button !== 0) return;
    pointer = event.pointerId;
    lastX = event.clientX;
    lastY = event.clientY;
    app.canvas.setPointerCapture(pointer);
  });
  app.canvas.addEventListener("pointermove", (event) => {
    if (event.pointerId !== pointer) return;
    scene.root.position.set(
      scene.root.x + event.clientX - lastX,
      scene.root.y + event.clientY - lastY,
    );
    lastX = event.clientX;
    lastY = event.clientY;
    invalidateCamera();
  });
  const release = (event: PointerEvent): void => {
    if (event.pointerId === pointer) pointer = null;
  };
  app.canvas.addEventListener("pointerup", release);
  app.canvas.addEventListener("pointercancel", release);
  app.canvas.addEventListener("lostpointercapture", release);
  app.canvas.addEventListener("wheel", (event) => {
    event.preventDefault();
    const box = app.canvas.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    const old = scene.root.scale.x;
    const scale = Math.max(0.025, Math.min(3, old * Math.exp(-event.deltaY * 0.001)));
    scene.root.position.set(
      x - (x - scene.root.x) * scale / old,
      y - (y - scene.root.y) * scale / old,
    );
    scene.root.scale.set(scale);
    invalidateCamera();
  }, { passive: false });

  const resize = new ResizeObserver(() => {
    app.renderer.resize(Math.max(1, viewport.clientWidth), Math.max(1, viewport.clientHeight));
    invalidateCamera();
  });
  resize.observe(viewport);
  fit();
  status.textContent = summary();
  status.dataset.ready = "true";

  // One scheduler: no idle redraw of static geometry. Benchmark mode forces
  // a render per display tick; simulated telemetry remains limited to 30 Hz.
  function frame(timestamp: number): void {
    const start = performance.now();
    if (scene.visibleControlCount > 0 && timestamp - lastTelemetry >= 1000 / 30 - 0.5) {
      scene.updateIndicators(timestamp / 1000);
      lastTelemetry = timestamp;
      dirty = true;
    }
    if (dirty || measurement) {
      app.render();
      dirty = false;
      measurement?.record(timestamp, performance.now() - start);
    }
    if (measurement && timestamp - measurementStart >= 5000) finish();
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
