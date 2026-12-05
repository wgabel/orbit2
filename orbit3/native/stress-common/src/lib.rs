//! Shared, device-independent diagnostic workload. Build before playback.
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use std::collections::BTreeMap;

/// Construct identical quiet oscillator chains on every native test platform.
/// Caller validates voice count (1–512); construction allocates.
pub fn workload(voices: u32) -> Patch {
    let mut patch = Patch::default();
    for index in 0..voices {
        let osc = format!("osc{index}");
        let gain = format!("gain{index}");
        let out = format!("out{index}");
        patch.nodes.extend([
            Node {
                id: osc.clone(),
                kind: NodeKind::Oscillator,
                parameters: BTreeMap::from([("frequency".into(), f64::from(220 + index))]),
            },
            Node {
                id: gain.clone(),
                kind: NodeKind::Gain,
                parameters: BTreeMap::from([("gain".into(), 0.05 / f64::from(voices))]),
            },
            Node {
                id: out.clone(),
                kind: NodeKind::Output,
                parameters: BTreeMap::new(),
            },
        ]);
        for (from, to) in [(&osc, &gain), (&gain, &out)] {
            patch.connections.push(Connection {
                amount: 1.0,
                from: Endpoint {
                    node: from.clone(),
                    port: "audio_out".into(),
                },
                to: Endpoint {
                    node: to.clone(),
                    port: "audio_in".into(),
                },
            });
        }
    }
    patch
}

