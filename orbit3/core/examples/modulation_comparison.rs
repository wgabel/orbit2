//! Paired release benchmark of actual prepared gain-modulation graphs.
//! Only the slow source kind differs; elapsed render time is a hosted
//! diagnostic, not thread CPU time, hardware underruns or a timing gate.
use orbit_core::dsp::Engine;
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use std::collections::BTreeMap;
use std::time::Instant;

const RATE: f64 = 48_000.0;
const FRAMES: usize = 128;
const WARMUP: usize = 256;
const BLOCKS: usize = 2000;

fn connect(from: &str, port: &str, to: &str, input: &str, amount: f64) -> Connection {
    Connection {
        from: Endpoint {
            node: from.into(),
            port: port.into(),
        },
        to: Endpoint {
            node: to.into(),
            port: input.into(),
        },
        amount,
    }
}

/// Each independent voice has one slow source, carrier, gain and output.
/// Frequencies differ between voices; summed peak is bounded by 0.35.
fn workload(voices: usize, control: bool) -> Patch {
    let mut patch = Patch::default();
    for i in 0..voices {
        let ids = [
            format!("mod{i}"),
            format!("osc{i}"),
            format!("gain{i}"),
            format!("out{i}"),
        ];
        let slow_kind = if control {
            NodeKind::Lfo
        } else {
            NodeKind::Oscillator
        };
        let slow_port = if control { "control_out" } else { "audio_out" };
        let specs = [
            (
                slow_kind,
                BTreeMap::from([("frequency".into(), 0.5 + (i % 40) as f64 * 0.5)]),
            ),
            (
                NodeKind::Oscillator,
                BTreeMap::from([("frequency".into(), 110.0 + (i % 97) as f64 * 7.0)]),
            ),
            (
                NodeKind::Gain,
                BTreeMap::from([
                    ("gain".into(), 0.2 / voices as f64),
                    ("gain_depth".into(), 0.15 / voices as f64),
                ]),
            ),
            (NodeKind::Output, BTreeMap::new()),
        ];
        for (id, (kind, parameters)) in ids.iter().zip(specs) {
            patch.nodes.push(Node {
                id: id.clone(),
                kind,
                parameters,
            });
        }
        let amount = if i.is_multiple_of(2) { 1.0 } else { -1.0 };
        patch
            .connections
            .push(connect(&ids[0], slow_port, &ids[2], "gain_in", amount));
        patch
            .connections
            .push(connect(&ids[1], "audio_out", &ids[2], "audio_in", 1.0));
        patch
            .connections
            .push(connect(&ids[2], "audio_out", &ids[3], "audio_in", 1.0));
    }
    patch
}

struct Trial {
    engine: Engine,
    samples: [f32; FRAMES],
    times: Vec<f64>,
    peak: f64,
    energy: f64,
}

impl Trial {
    fn new(voices: usize, control: bool) -> Self {
        let engine = Engine::prepare(&workload(voices, control), RATE, FRAMES).unwrap();
        assert_eq!(engine.kernel_count(), voices * 4);
        assert_eq!(engine.fused_chain_count(), 0);
        assert_eq!(engine.scratch_buffer_count(), 3);
        Self {
            engine,
            samples: [0.0; FRAMES],
            times: Vec::with_capacity(BLOCKS),
            peak: 0.0,
            energy: 0.0,
        }
    }

    /// Time only render; analyze the same samples outside the timed interval.
    fn block(&mut self, measured: bool) {
        let start = Instant::now();
        self.engine
            .render(std::hint::black_box(&mut self.samples))
            .unwrap();
        let ns = start.elapsed().as_secs_f64() * 1e9;
        if measured {
            self.times.push(ns);
            for sample in self.samples {
                assert!(sample.is_finite());
                let value = f64::from(sample);
                self.peak = self.peak.max(value.abs());
                self.energy += value * value;
            }
        }
    }

    fn report(&mut self, voices: usize, mode: &str) {
        self.times.sort_by(f64::total_cmp);
        let budget = FRAMES as f64 / RATE * 1e9;
        assert!(self.energy > 0.0);
        assert!(self.peak <= 0.350001);
        println!(
            "{}",
            serde_json::json!({
                "mode": mode,
                "voices": voices,
                "nodes": self.engine.kernel_count(),
                "scratch_buffers": self.engine.scratch_buffer_count(),
                "sample_rate": RATE,
                "block_frames": FRAMES,
                "blocks": BLOCKS,
                "mean_ns": self.times.iter().sum::<f64>() / BLOCKS as f64,
                "p95_ns": self.times[BLOCKS * 95 / 100 - 1],
                "p99_ns": self.times[BLOCKS * 99 / 100 - 1],
                "max_ns": self.times[BLOCKS - 1],
                "budget_ns": budget,
                "budget_misses": self.times.iter().filter(|&&t| t > budget).count(),
                "peak": self.peak,
                "rms": (self.energy / (BLOCKS * FRAMES) as f64).sqrt()
            })
        );
    }
}

fn main() {
    for voices in [32, 128, 256] {
        let mut audio = Trial::new(voices, false);
        let mut control = Trial::new(voices, true);
        let mut max_error = 0.0_f64;
        let mut squared_error = 0.0_f64;
        for i in 0..WARMUP + BLOCKS {
            let measured = i >= WARMUP;
            if i.is_multiple_of(2) {
                audio.block(measured);
                control.block(measured);
            } else {
                control.block(measured);
                audio.block(measured);
            }
            for (&a, &b) in audio.samples.iter().zip(&control.samples) {
                assert!(a.is_finite() && b.is_finite());
                let error = f64::from(a) - f64::from(b);
                max_error = max_error.max(error.abs());
                if measured {
                    squared_error += error * error;
                }
            }
        }
        // At 20 Hz the linear-interpolation error bound is about 0.000878
        // per source. Total depth is 0.15, so allow 0.00015 for table and
        // float summation error as well. This is a quality, not speed, gate.
        assert!(max_error < 0.00015, "modulated sample error {max_error}");
        audio.report(voices, "audio_rate_fixed_table");
        control.report(voices, "control_rate_lfo");
        println!(
            "{}",
            serde_json::json!({
                "voices": voices,
                "max_sample_error": max_error,
                "rms_error": (squared_error / (BLOCKS * FRAMES) as f64).sqrt()
            })
        );
    }
}
