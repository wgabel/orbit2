//! Mixed-kernel benchmark: distinct sine voices and periodically struck
//! physical marimbas. No device or hard timing assertion.
#[cfg(feature = "faust-instruments")]
mod benchmark {
    use orbit_core::dsp::{BufferMode, Engine, ExecutionMode, ParameterTarget, SineAlgorithm};
    use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
    use std::collections::BTreeMap;
    use std::time::Instant;

    const RATE: f64 = 48000.0;
    const FRAMES: usize = 128;
    const BLOCKS: usize = 3000;

    fn patch(sines: usize, bars: usize) -> Patch {
        let mut patch = Patch::default();
        for i in 0..sines + bars {
            let ids = [format!("voice{i}"), format!("gain{i}"), format!("out{i}")];
            let bar = i >= sines;
            let frequency = 220.0 * 2.0_f64.powf((i % 19) as f64 / 12.0);
            let mut parameters = BTreeMap::from([("frequency".into(), frequency)]);
            if bar {
                parameters.insert("gate".into(), 0.0);
            }
            patch.nodes.extend([
                Node {
                    id: ids[0].clone(),
                    kind: if bar {
                        NodeKind::Marimba
                    } else {
                        NodeKind::Oscillator
                    },
                    parameters,
                },
                Node {
                    id: ids[1].clone(),
                    kind: NodeKind::Gain,
                    parameters: BTreeMap::from([("gain".into(), 0.2 / (sines + bars) as f64)]),
                },
                Node {
                    id: ids[2].clone(),
                    kind: NodeKind::Output,
                    parameters: BTreeMap::new(),
                },
            ]);
            for pair in ids.windows(2) {
                patch.connections.push(Connection {
                    amount: 1.0,
                    from: Endpoint {
                        node: pair[0].clone(),
                        port: "audio_out".into(),
                    },
                    to: Endpoint {
                        node: pair[1].clone(),
                        port: "audio_in".into(),
                    },
                });
            }
        }
        patch
    }

    struct Trial {
        engine: Engine,
        gates: Vec<ParameterTarget>,
        gains: Vec<ParameterTarget>,
        samples: [f32; FRAMES],
        times: Vec<f64>,
        peak: f64,
        energy: f64,
        active_energy: f64,
    }

    impl Trial {
        fn new(patch: &Patch, sines: usize, bars: usize, optimized: bool) -> Self {
            let engine = if optimized {
                Engine::prepare_with_storage(
                    patch,
                    RATE,
                    FRAMES,
                    SineAlgorithm::FixedPointTable,
                    ExecutionMode::FusedChains,
                    BufferMode::Reuse,
                )
            } else {
                Engine::prepare_with_sine(patch, RATE, FRAMES, SineAlgorithm::Direct)
            }
            .unwrap();
            let gates = (sines..sines + bars)
                .map(|i| {
                    engine
                        .parameter_target(&format!("voice{i}"), "gate")
                        .unwrap()
                })
                .collect();
            let gains = (0..sines)
                .map(|i| {
                    engine
                        .parameter_target(&format!("gain{i}"), "gain")
                        .unwrap()
                })
                .collect();
            Self {
                engine,
                gates,
                gains,
                samples: [0.0; FRAMES],
                times: Vec::with_capacity(BLOCKS),
                peak: 0.0,
                energy: 0.0,
                active_energy: 0.0,
            }
        }

        // All controls are resolved before timing. Include gate/gain updates
        // in measured time. Analyze samples only after the timed block.
        fn block(&mut self, index: usize, measured: bool) {
            let start = Instant::now();
            if index.is_multiple_of(64) {
                for (i, &gate) in self.gates.iter().enumerate() {
                    self.engine.set_parameter(gate, 0.0).unwrap();
                    if (index / 64 + i).is_multiple_of(4) {
                        self.engine.set_parameter(gate, 1.0).unwrap();
                    }
                }
            }
            if index.is_multiple_of(16) {
                for (i, &gain) in self.gains.iter().enumerate() {
                    let level = 0.1 + 0.05 * ((i + index / 16) % 4) as f64;
                    self.engine
                        .set_parameter(gain, level / (self.gains.len() + self.gates.len()) as f64)
                        .unwrap();
                }
            }
            self.engine.render(&mut self.samples).unwrap();
            let ns = start.elapsed().as_secs_f64() * 1e9;
            if measured {
                self.times.push(ns);
                for sample in self.samples {
                    assert!(sample.is_finite());
                    let value = f64::from(sample);
                    self.peak = self.peak.max(value.abs());
                    self.energy += value * value;
                    if index < 512 {
                        self.active_energy += value * value;
                    }
                }
            }
        }

        fn report(&mut self, sines: usize, bars: usize, name: &str) {
            self.times.sort_by(f64::total_cmp);
            let deadline = FRAMES as f64 / RATE * 1e9;
            assert!(self.active_energy > 0.0);
            println!(
                "{}",
                serde_json::json!({
                    "mode": name,
                    "sines": sines,
                    "marimbas": bars,
                    "nodes": self.engine.kernel_count(),
                    "fused_chains": self.engine.fused_chain_count(),
                    "scratch_buffers": self.engine.scratch_buffer_count(),
                    "sample_rate": RATE,
                    "block_frames": FRAMES,
                    "blocks": BLOCKS,
                    "mean_ns": self.times.iter().sum::<f64>() / BLOCKS as f64,
                    "p95_ns": self.times[BLOCKS * 95 / 100 - 1],
                    "p99_ns": self.times[BLOCKS * 99 / 100 - 1],
                    "max_ns": self.times[BLOCKS - 1],
                    "budget_ns": deadline,
                    "budget_misses": self.times.iter().filter(|&&t| t > deadline).count(),
                    "peak": self.peak,
                    "rms": (self.energy / (BLOCKS * FRAMES) as f64).sqrt()
                })
            );
        }
    }

    pub fn run() {
        for (sines, bars) in [(16, 4), (64, 16), (128, 32)] {
            let document = patch(sines, bars);
            let mut baseline = Trial::new(&document, sines, bars, false);
            let mut optimized = Trial::new(&document, sines, bars, true);
            assert_eq!(optimized.engine.fused_chain_count(), sines);
            assert_eq!(optimized.engine.scratch_buffer_count(), 2);
            let mut max_error = 0.0_f32;
            for index in 0..(BLOCKS + 256) {
                let measured = index >= 256;
                if index.is_multiple_of(2) {
                    baseline.block(index, measured);
                    optimized.block(index, measured);
                } else {
                    optimized.block(index, measured);
                    baseline.block(index, measured);
                }
                for (&a, &b) in baseline.samples.iter().zip(&optimized.samples) {
                    max_error = max_error.max((a - b).abs());
                }
            }
            assert!(max_error < 1e-5, "mixed signal error {max_error}");
            baseline.report(sines, bars, "original");
            optimized.report(sines, bars, "optimized");
            println!(
                "{}",
                serde_json::json!({"sines": sines, "marimbas": bars, "max_sample_error": max_error})
            );
        }
    }
}

fn main() {
    #[cfg(feature = "faust-instruments")]
    benchmark::run();
    #[cfg(not(feature = "faust-instruments"))]
    eprintln!("Run with --features faust-instruments");
}
