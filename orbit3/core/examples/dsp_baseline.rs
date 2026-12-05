//! Diagnostic release-mode benchmark; not a hard real-time deadline guarantee.
use orbit_core::dsp::{Engine, SineAlgorithm};
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use std::collections::BTreeMap;
use std::time::Instant;

const RATE: u32 = 48_000;
const FRAMES: usize = 128;
const WARMUP: usize = 256;
const BLOCKS: usize = 10_000;

fn node(id: String, kind: NodeKind, parameters: BTreeMap<String, f64>) -> Node {
    Node {
        id,
        kind,
        parameters,
    }
}

fn connect(from: &str, to: &str) -> Connection {
    Connection {
        amount: 1.0,
        from: Endpoint {
            node: from.into(),
            port: "audio_out".into(),
        },
        to: Endpoint {
            node: to.into(),
            port: "audio_in".into(),
        },
    }
}

fn workload(voices: u32) -> Patch {
    let mut patch = Patch::default();
    for i in 0..voices {
        let osc = format!("osc{i}");
        let gain = format!("gain{i}");
        let out = format!("out{i}");
        patch.nodes.push(node(
            osc.clone(),
            NodeKind::Oscillator,
            BTreeMap::from([("frequency".into(), f64::from(220 + 17 * i))]),
        ));
        patch.nodes.push(node(
            gain.clone(),
            NodeKind::Gain,
            BTreeMap::from([("gain".into(), 0.5 / f64::from(voices))]),
        ));
        patch
            .nodes
            .push(node(out.clone(), NodeKind::Output, BTreeMap::new()));
        patch.connections.push(connect(&osc, &gain));
        patch.connections.push(connect(&gain, &out));
    }
    patch
}

fn main() {
    let voices: u32 = std::env::args()
        .nth(1)
        .expect("voice count")
        .parse()
        .expect("integer voice count");
    assert!(matches!(voices, 1 | 32));
    let mut engine = Engine::prepare_with_sine(
        &workload(voices),
        f64::from(RATE),
        FRAMES,
        SineAlgorithm::Direct,
    )
    .unwrap();
    let mut output = [0.0; FRAMES];
    let mut timings = Vec::with_capacity(BLOCKS);
    for _ in 0..WARMUP {
        engine.render(&mut output).unwrap();
    }
    let mut energy = 0.0_f64;
    let mut peak = 0.0_f64;
    for _ in 0..BLOCKS {
        let start = Instant::now();
        engine.render(std::hint::black_box(&mut output)).unwrap();
        timings.push(start.elapsed().as_secs_f64() * 1e9);
        for sample in output {
            let sample = f64::from(sample);
            energy += sample * sample;
            peak = peak.max(sample.abs());
        }
    }
    let mean = timings.iter().sum::<f64>() / BLOCKS as f64;
    timings.sort_by(f64::total_cmp);
    let deadline = FRAMES as f64 / f64::from(RATE) * 1e9;
    println!(
        "{}",
        serde_json::json!({
            "backend": "rust_modular",
            "voices": voices,
            "sample_rate": RATE,
            "frames": FRAMES,
            "blocks": BLOCKS,
            "mean_ns": mean,
            "p95_ns": timings[BLOCKS * 95 / 100 - 1],
            "p99_ns": timings[BLOCKS * 99 / 100 - 1],
            "max_ns": timings[BLOCKS - 1],
            "deadline_ns": deadline,
            "deadline_misses": timings.iter().filter(|&&t| t > deadline).count(),
            "rms": (energy / (BLOCKS * FRAMES) as f64).sqrt(),
            "peak": peak
        })
    );
}
