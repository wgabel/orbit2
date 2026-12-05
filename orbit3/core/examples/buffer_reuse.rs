//! Controlled scratch-storage benchmark. No device or wall-time assertions.
use orbit_core::dsp::{BufferMode, Engine, ExecutionMode, SineAlgorithm};
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use std::collections::BTreeMap;
use std::time::Instant;

const FRAMES: usize = 128;
const RATE: f64 = 48000.0;
const BLOCKS: usize = 2000;

fn workload(voices: usize) -> Patch {
    let mut patch = Patch::default();
    for i in 0..voices {
        let ids = [
            format!("osc{i}"),
            format!("gain{i}"),
            format!("gain2_{i}"),
            format!("out{i}"),
        ];
        for (index, kind) in [
            NodeKind::Oscillator,
            NodeKind::Gain,
            NodeKind::Gain,
            NodeKind::Output,
        ]
        .into_iter()
        .enumerate()
        {
            let parameters = match index {
                0 => BTreeMap::from([("frequency".into(), 110.0 + i as f64 * 3.0)]),
                1 => BTreeMap::from([("gain".into(), 0.5)]),
                2 => BTreeMap::from([("gain".into(), 0.5 / voices as f64)]),
                _ => BTreeMap::new(),
            };
            patch.nodes.push(Node {
                id: ids[index].clone(),
                kind,
                parameters,
            });
        }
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

fn prepare(patch: &Patch, mode: BufferMode) -> Engine {
    Engine::prepare_with_storage(
        patch,
        RATE,
        FRAMES,
        SineAlgorithm::FixedPointTable,
        ExecutionMode::FusedChains,
        mode,
    )
    .unwrap()
}

fn measure(engine: &mut Engine, timings: &mut Vec<f64>, output: &mut [f32]) {
    let start = Instant::now();
    engine.render(std::hint::black_box(output)).unwrap();
    timings.push(start.elapsed().as_secs_f64() * 1e9);
}

fn report(voices: usize, mode: &str, engine: &Engine, timings: &mut [f64]) {
    timings.sort_by(f64::total_cmp);
    println!(
        "{}",
        serde_json::json!({
            "voices": voices,
            "buffer_mode": mode,
            "nodes": engine.kernel_count(),
            "fused_chains": engine.fused_chain_count(),
            "scratch_buffers": engine.scratch_buffer_count(),
            "scratch_sample_bytes": engine.scratch_buffer_count() * FRAMES * 4,
            "mean_ns": timings.iter().sum::<f64>() / BLOCKS as f64,
            "p95_ns": timings[BLOCKS * 95 / 100 - 1],
            "p99_ns": timings[BLOCKS * 99 / 100 - 1],
            "max_ns": timings[BLOCKS - 1]
        })
    );
}

fn main() {
    for voices in [128, 256] {
        let patch = workload(voices);
        let mut dedicated = prepare(&patch, BufferMode::Dedicated);
        let mut reused = prepare(&patch, BufferMode::Reuse);
        assert_eq!(dedicated.fused_chain_count(), 0);
        assert_eq!(reused.fused_chain_count(), 0);
        assert_eq!(dedicated.scratch_buffer_count(), voices * 4);
        assert_eq!(reused.scratch_buffer_count(), 2);
        let mut x = [0.0; FRAMES];
        let mut y = [0.0; FRAMES];
        for _ in 0..256 {
            dedicated.render(&mut x).unwrap();
            reused.render(&mut y).unwrap();
            assert_eq!(x, y);
        }
        let mut a = Vec::with_capacity(BLOCKS);
        let mut b = Vec::with_capacity(BLOCKS);
        for i in 0..BLOCKS {
            if i % 2 == 0 {
                measure(&mut dedicated, &mut a, &mut x);
                measure(&mut reused, &mut b, &mut y);
            } else {
                measure(&mut reused, &mut b, &mut y);
                measure(&mut dedicated, &mut a, &mut x);
            }
            assert_eq!(x, y);
        }
        report(voices, "dedicated", &dedicated, &mut a);
        report(voices, "reuse", &reused, &mut b);
    }
}
