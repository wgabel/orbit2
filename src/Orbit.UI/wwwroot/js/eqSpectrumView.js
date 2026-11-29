import { SpectrumAnalyzer, spectrumFrequencyPosition } from "./spectrumAnalysis.js";

const width = 300, height = 160, minimum = 20, floorDb = -100;

// Keep the EQ's exact frequency scale. Group FFT bins by SVG column to
// preserve narrow peaks without creating thousands of SVG path segments.
export function spectrumPath(spectrum, maximum, filled) {
    if (!spectrum || !(maximum > minimum)) return "";
    const { decibels, binWidth } = spectrum;
    let column = -1, peak = -Infinity;
    const points = [];
    const flush = () => {
        if (column < 0) return;
        const db = Math.max(floorDb, Math.min(0, peak));
        points.push([column, Math.round(height * db / floorDb)]);
    };
    for (let bin = 1; bin < decibels.length; bin++) {
        const frequency = bin * binWidth;
        if (frequency < minimum) continue;
        if (frequency > maximum) break;
        const x = Math.round(width * spectrumFrequencyPosition(frequency, minimum, maximum));
        if (x !== column) { flush(); column = x; peak = -Infinity; }
        peak = Math.max(peak, decibels[bin]);
    }
    flush();
    if (!points.length) return "";
    const trace = points.map(([x, y], i) => (i ? "L" : "M") + x + " " + y).join(" ");
    return filled ? trace + " L" + points.at(-1)[0] + " " + height + " L" + points[0][0] + " " + height + " Z" : trace;
}

const availabilityText = availability => availability === 0 ? "stopped" :
    availability === 1 ? "unrouted" : availability === 4 ? "capacity" :
    availability === 5 ? "unsupported" : "waiting";

class SpectrumTrace {
    #audio; #resolver; #lease; #output; #path; #status;
    #binding = null; #analyzer = new SpectrumAnalyzer(8192, "hann", 0.15);
    #epoch = 0; #pending = false; #lastResolve = -Infinity;

    constructor(audio, resolver, lease, output, path, status) {
        this.#audio = audio; this.#resolver = resolver; this.#lease = lease;
        this.#output = output; this.#path = path; this.#status = status;
    }

    #setStatus(message) {
        const value = (this.#output ? "Output" : "Input") + " · " + message;
        if (this.#status.textContent !== value) this.#status.textContent = value;
    }

    #clear(message) {
        this.#analyzer.reset();
        this.#path.removeAttribute("d");
        this.#setStatus(message);
    }

    #releaseBinding() {
        const binding = this.#binding;
        this.#binding = null;
        if (binding?.soundId) this.#audio.releaseSignal(binding.soundId, this.#lease, binding.generation);
    }

    pause() {
        this.#epoch++;
        this.#lastResolve = -Infinity;
        this.#releaseBinding();
        this.#clear("paused");
    }

    async #resolve() {
        this.#pending = true;
        const epoch = this.#epoch;
        try {
            const next = await this.#resolver.invokeMethodAsync("ResolveSpectrumBinding", this.#output);
            if (epoch !== this.#epoch) return;
            const old = this.#binding;
            if (!old || old.soundId !== next.soundId || old.generation !== next.generation ||
                old.channel !== next.channel || old.availability !== next.availability) {
                this.#releaseBinding();
                this.#clear(availabilityText(next.availability));
                this.#binding = next;
            }
        } catch {
            if (epoch === this.#epoch) {
                this.#releaseBinding();
                this.#clear("unavailable");
            }
        } finally { this.#pending = false; }
    }

    update(timestamp, maximum) {
        if (timestamp - this.#lastResolve >= 250 && !this.#pending) {
            this.#lastResolve = timestamp;
            void this.#resolve();
        }
        const binding = this.#binding;
        if (!binding || binding.availability !== 3) {
            if (binding) this.#clear(availabilityText(binding.availability));
            return;
        }
        try {
            const result = this.#audio.readObservationWindow(binding.soundId, binding.generation, this.#lease, binding.channel);
            const frame = result.frame;
            if (!frame || frame.generation !== binding.generation) {
                this.#clear(availabilityText(result.availability));
                return;
            }
            const spectrum = this.#analyzer.analyze(frame.samples, frame.sampleRate, frame.time);
            this.#path.setAttribute("d", spectrumPath(spectrum, maximum, !this.#output));
            this.#setStatus("live");
        } catch {
            this.#clear("unavailable");
        }
    }
}

// One renderer per expanded EQ. Input is automatic; output consumes a second
// observation lease only when explicitly selected. No graph edits or samples
// cross .NET interop, and a hidden view never retains a capture slot.
export async function mountEqSpectrum(plot, audioPath, resolver, inputLease, outputLease) {
    const audio = await import(new URL(audioPath, document.baseURI).href);
    const root = plot.closest(".multiband-eq");
    const toggle = root.querySelector("[data-eq-output-toggle]");
    const outputStatus = root.querySelector("[data-eq-output-status]");
    const input = new SpectrumTrace(audio, resolver, inputLease, false,
        plot.querySelector("[data-eq-spectrum-input]"), root.querySelector("[data-eq-input-status]"));
    const output = new SpectrumTrace(audio, resolver, outputLease, true,
        plot.querySelector("[data-eq-spectrum-output]"), outputStatus);
    let visible = false, disposed = false, showOutput = false, animation = 0, lastDraw = -Infinity;
    const active = () => !disposed && visible && !document.hidden && plot.isConnected;
    const tick = timestamp => {
        animation = 0;
        if (!active()) { visibilityChanged(); return; }
        animation = requestAnimationFrame(tick);
        if (timestamp - lastDraw < 1000 / 20) return;
        lastDraw = timestamp;
        const maximum = Number(plot.dataset.spectrumMaximum);
        input.update(timestamp, maximum);
        if (showOutput) output.update(timestamp, maximum);
    };
    const visibilityChanged = () => {
        if (!active()) {
            cancelAnimationFrame(animation);
            animation = 0;
            input.pause();
            output.pause();
        } else if (!animation) {
            lastDraw = -Infinity;
            animation = requestAnimationFrame(tick);
        }
    };
    const toggleOutput = () => {
        showOutput = !showOutput;
        toggle.setAttribute("aria-pressed", String(showOutput));
        outputStatus.hidden = !showOutput;
        if (!showOutput) output.pause();
    };
    const observer = new IntersectionObserver(entries => {
        visible = entries[0].isIntersecting;
        visibilityChanged();
    });
    observer.observe(plot);
    document.addEventListener("visibilitychange", visibilityChanged);
    toggle.addEventListener("click", toggleOutput);
    return {
        dispose() {
            if (disposed) return;
            disposed = true;
            observer.disconnect();
            document.removeEventListener("visibilitychange", visibilityChanged);
            toggle.removeEventListener("click", toggleOutput);
            visibilityChanged();
        }
    };
}
