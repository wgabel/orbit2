import test from "node:test";
import assert from "node:assert/strict";
import { mountEqPlot } from "../../src/Orbit.UI/wwwroot/js/canvasDom.js";

function fixture() {
    const listeners = new Map(), frames = new Map(), calls = [];
    let capture, frameId = 0, releaseMove;
    const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame];
    globalThis.requestAnimationFrame = fn => { frames.set(++frameId, fn); return frameId; };
    globalThis.cancelAnimationFrame = id => frames.delete(id);
    const marker = { setAttribute() {} };
    const point = { dataset: { eqBand: "1", enabled: "1", frequency: "1000", gain: "0" } };
    const plot = {
        dataset: { editable: "true", nextBand: "2" }, focus() {},
        querySelector: () => marker, getBoundingClientRect: () => ({ left: 10, top: 20, width: 200, height: 100 }),
        addEventListener: (name, fn) => listeners.set(name, fn), removeEventListener: name => listeners.delete(name),
        setPointerCapture: id => { capture = id; }, hasPointerCapture: id => capture === id,
        releasePointerCapture: id => { capture = undefined; listeners.get("lostpointercapture")?.({ pointerId: id }); }
    };
    const receiver = { invokeMethodAsync(method, ...args) {
        calls.push({ method, args });
        if (method === "MovePointAsync") return new Promise(resolve => { releaseMove = resolve; });
        return Promise.resolve();
    } };
    const controller = mountEqPlot(plot, receiver);
    const emit = (name, extra = {}) => listeners.get(name)?.({
        isPrimary: true, button: 0, pointerId: 7, clientX: 100, clientY: 70,
        target: { closest: () => point }, preventDefault() {}, stopPropagation() {}, ...extra
    });
    const tick = () => { const scheduled = [...frames.values()]; frames.clear(); scheduled.forEach(fn => fn()); };
    const settle = () => new Promise(resolve => setImmediate(resolve));
    const completeMove = async () => { assert.ok(releaseMove); const resolve = releaseMove; releaseMove = undefined; resolve(true); await settle(); };
    return { calls, emit, tick, settle, completeMove, dispose() {
        controller.dispose();
        [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = saved;
    } };
}

test("existing EQ drag sends live positions, coalesces backlog, flushes release and finishes once", async () => {
    const f = fixture();
    try {
        f.emit("pointerdown");
        f.emit("pointermove", { clientX: 130, clientY: 50 });
        f.tick();
        assert.equal(f.calls[0].method, "MovePointAsync");
        assert.equal(f.calls[0].args[2], .6);
        f.emit("pointermove", { clientX: 150 });
        f.emit("pointermove", { clientX: 170 });
        f.tick();
        assert.equal(f.calls.length, 1, "Only one move may be in flight");
        f.emit("pointerup", { clientX: 190, clientY: 30 });
        await f.completeMove();
        assert.equal(f.calls[1].method, "MovePointAsync");
        assert.equal(f.calls[1].args[2], .9);
        assert.equal(f.calls[1].args[0], f.calls[0].args[0]);
        await f.completeMove();
        assert.deepEqual(f.calls[2], { method: "FinishPointAsync", args: [f.calls[0].args[0], false] });
        assert.equal(f.calls.length, 3);
    } finally { f.dispose(); }
});

test("cancel drops queued coordinates and requests one rollback after the in-flight move", async () => {
    const f = fixture();
    try {
        f.emit("pointerdown");
        f.emit("pointermove", { clientX: 130 });
        f.tick();
        f.emit("pointermove", { clientX: 170 });
        f.emit("pointercancel");
        f.emit("pointerup");
        await f.completeMove();
        assert.deepEqual(f.calls.map(call => call.method), ["MovePointAsync", "FinishPointAsync"]);
        assert.deepEqual(f.calls[1].args, [f.calls[0].args[0], true]);
    } finally { f.dispose(); }
});

test("new point remains one atomic release-time edit", async () => {
    const f = fixture();
    try {
        f.emit("pointerdown", { target: { closest: () => null } });
        f.emit("pointermove", { clientX: 130 });
        f.tick();
        assert.equal(f.calls.length, 0);
        f.emit("pointerup", { clientX: 150 });
        await f.settle();
        assert.deepEqual(f.calls.map(call => call.method), ["CommitPointAsync"]);
        assert.equal(f.calls[0].args[0], 2);
    } finally { f.dispose(); }
});
