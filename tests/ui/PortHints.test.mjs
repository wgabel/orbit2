import test from "node:test";
import assert from "node:assert/strict";
import { mountPortHints, portHelpPosition, trapNodeHelpFocus } from "../../src/Orbit.UI/wwwroot/js/canvasDom.js";

test("port help is clamped in screen-space, not scaled node coordinates", () => {
    const bounds = { width: 390, height: 650 };
    assert.deepEqual(portHelpPosition({ left: 80, top: 70, bottom: 94 },
        bounds, { width: 250, height: 90 }, 8), { left: 80, top: 102 });

    const bottomRight = portHelpPosition({ left: 380, top: 610, bottom: 634 },
        bounds, { width: 250, height: 90 }, 8);
    assert.deepEqual(bottomRight, { left: 132, top: 512 });

    const tiny = portHelpPosition({ left: 10, top: 15, bottom: 20 },
        { width: 70, height: 60 }, { width: 55, height: 45 }, 8);
    assert.ok(tiny.left >= 8 && tiny.top >= 8);
});

test("re-entrant canvas mounting reuses one tooltip and disposes cleanly", () => {
    const previousWindow = globalThis.window;
    let appended = 0, removed = 0;
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
    const element = () => ({
        hidden: false, dataset: {},
        setAttribute() {}, append() {}, remove() { removed++; }
    });
    const viewport = {
        ownerDocument: { createElement: element },
        append() { appended++; },
        addEventListener() {}, removeEventListener() {}
    };
    try {
        const first = mountPortHints(viewport);
        const repeat = mountPortHints(viewport);
        assert.strictEqual(repeat, first);
        assert.equal(appended, 1, "only one hint surface may be created");
        first.dispose();
        first.dispose();
        assert.equal(removed, 1, "disposal is safe to repeat");
        const afterDispose = mountPortHints(viewport);
        assert.notStrictEqual(afterDispose, first);
        assert.equal(appended, 2);
        afterDispose.dispose();
    } finally {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
    }
});

test("mobile popup Back cleanup is idempotent and never pops the page twice", async () => {
    const globals = ["window", "document", "history", "matchMedia"];
    const original = Object.fromEntries(globals.map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
    const install = (key, value) => Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
    const listeners = new Map();
    const historyStack = [{ page: "patch" }];
    let backCount = 0, dismissCount = 0;
    const history = {
        get state() { return historyStack.at(-1); },
        pushState(state) { historyStack.push(state); },
        back() { backCount++; historyStack.pop(); listeners.get("popstate")?.(); }
    };
    const panel = {
        addEventListener(type, cb) { listeners.set("panel-" + type, cb); },
        removeEventListener(type) { listeners.delete("panel-" + type); },
        querySelectorAll() { return []; }
    };
    const viewport = { querySelector() { return panel; } };
    const receiver = { invokeMethodAsync(method) {
        assert.equal(method, "DismissNodeHelpFromBackAsync");
        dismissCount++;
        return Promise.resolve();
    } };
    install("matchMedia", () => ({ matches: true }));
    install("history", history);
    install("document", { activeElement: null });
    install("window", {
        addEventListener(type, cb) { listeners.set(type, cb); },
        removeEventListener(type) { listeners.delete(type); }
    });
    try {
        const popup = trapNodeHelpFocus(viewport, receiver);
        assert.equal(historyStack.length, 2);
        popup.dispose();
        popup.dispose();
        assert.equal(historyStack.length, 1);
        assert.equal(backCount, 1, "explicit close must not navigate twice");
        assert.equal(dismissCount, 0);

        const second = trapNodeHelpFocus(viewport, receiver);
        assert.equal(historyStack.length, 2);
        history.back();
        assert.equal(dismissCount, 1, "Back dismisses help");
        second.dispose();
        assert.equal(backCount, 2, "closing after Back must not pop again");
        assert.equal(historyStack.length, 1);
    } finally {
        for (const key of globals) {
            if (original[key]) Object.defineProperty(globalThis, key, original[key]);
            else delete globalThis[key];
        }
    }
});

test("compact parameter help reuses the connector popup and supports touch, focus, Escape and cancellation", () => {
    const oldWindow = globalThis.window;
    const oldStyle = globalThis.getComputedStyle;
    globalThis.window = { addEventListener() {}, removeEventListener() {} };
    globalThis.getComputedStyle = () => ({ paddingTop: "8px" });
    const listeners = new Map();
    const make = () => {
        const attributes = new Map();
        return {
            dataset: {}, isConnected: true, hidden: false, style: {}, children: [],
            offsetWidth: 250, offsetHeight: 90, textContent: "",
            setAttribute(key, value) { attributes.set(key, value); },
            getAttribute(key) { return attributes.get(key) ?? null; },
            removeAttribute(key) { attributes.delete(key); },
            append(...items) { this.children.push(...items); },
            remove() { this.isConnected = false; },
            contains(element) { return this === element; },
            closest() { return this; },
            matches() { return true; },
            getBoundingClientRect() { return { left: 80, top: 70, bottom: 94 }; }
        };
    };
    const button = make();
    button.dataset = { parameterTitle: "Frequency (Hz)", parameterHelp: "Controls the center frequency." };
    button.setAttribute("title", "Frequency (Hz)");
    button.setAttribute("aria-expanded", "false");
    const port = make();
    port.dataset = { portTitle: "Audio output", portHelp: "Processed audio." };
    let tooltip;
    const viewport = {
        dataset: {}, ownerDocument: { createElement: make },
        clientLeft: 0, clientTop: 0, clientWidth: 390, clientHeight: 650,
        getBoundingClientRect() { return { left: 0, top: 0 }; },
        querySelector() { return null; },
        append(element) { tooltip = element; },
        addEventListener(name, cb) { listeners.set(name, cb); },
        removeEventListener(name) { listeners.delete(name); }
    };
    const fire = (name, target = button, extra = {}) => listeners.get(name)({ target, ...extra });
    try {
        const controller = mountPortHints(viewport);
        fire("pointerover", button, { pointerType: "touch" });
        assert.equal(tooltip.hidden, true, "touch hover does not open help");
        fire("click");
        assert.equal(tooltip.hidden, false);
        assert.equal(tooltip.children[0].textContent, "Frequency (Hz)");
        assert.equal(tooltip.children[1].textContent, "Controls the center frequency.");
        assert.equal(button.getAttribute("aria-expanded"), "true");
        assert.equal(button.getAttribute("title"), null);
        assert.equal(tooltip.style.top, "102px");
        fire("pointerout");
        assert.equal(tooltip.hidden, false, "explicitly opened help stays visible");
        fire("pointerdown", button, { isPrimary: true });
        fire("click");
        assert.equal(tooltip.hidden, true, "second activation closes help");
        assert.equal(button.getAttribute("title"), "Frequency (Hz)");
        assert.equal(button.getAttribute("aria-expanded"), "false");
        fire("focusin");
        assert.equal(tooltip.hidden, false);
        let prevented = false;
        fire("keydown", button, { key: "Escape", preventDefault() { prevented = true; }, stopPropagation() {} });
        assert.equal(prevented, true);
        assert.equal(tooltip.hidden, true);
        fire("click");
        fire("pointerdown", button, { isPrimary: false });
        assert.equal(tooltip.hidden, true, "second pointer closes help before pinch");
        fire("pointerover", port, { pointerType: "mouse" });
        assert.equal(tooltip.children[0].textContent, "Audio output");
        fire("pointerdown", port);
        assert.equal(tooltip.hidden, true, "connector pointer gestures retain precedence");
        controller.dispose();
        assert.equal(listeners.size, 0);
    } finally {
        if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
        if (oldStyle === undefined) delete globalThis.getComputedStyle; else globalThis.getComputedStyle = oldStyle;
    }
});
