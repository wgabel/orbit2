//! Persistent musical graph; independent of visual layout and runtime DSP state.
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

pub const PATCH_VERSION: u32 = 1;

/// Stable node kind identifiers. Catalog entries are the source of port and parameter rules.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum NodeKind {
    Oscillator,
    Gain,
    Output,
    Lfo,
    Tremolo,
    Pulse,
    ControlValue,
    FmVoice,
    #[cfg(feature = "faust-instruments")]
    Marimba,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SignalKind {
    Audio,
    Control,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PortSpec {
    pub id: &'static str,
    pub signal: SignalKind,
    /// Modulation ports accept multiple weighted sources; ordinary ports do not.
    pub modulation: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct ParameterSpec {
    pub id: &'static str,
    pub default: f64,
    pub min: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Copy, Serialize)]
pub struct NodeSpec {
    pub kind: NodeKind,
    pub inputs: &'static [PortSpec],
    pub outputs: &'static [PortSpec],
    pub parameters: &'static [ParameterSpec],
}

const AUDIO_IN: PortSpec = PortSpec {
    id: "audio_in",
    signal: SignalKind::Audio,
    modulation: false,
};
const AUDIO_OUT: PortSpec = PortSpec {
    id: "audio_out",
    signal: SignalKind::Audio,
    modulation: false,
};

const CATALOG: &[NodeSpec] = &[
    NodeSpec {
        kind: NodeKind::Oscillator,
        inputs: &[PortSpec {
            id: "frequency_in",
            signal: SignalKind::Audio,
            modulation: true,
        }],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "frequency",
                default: 440.0,
                min: 0.0,
                max: 20_000.0,
            },
            ParameterSpec {
                id: "frequency_depth",
                default: 100.0,
                min: 0.0,
                max: 20_000.0,
            },
        ],
    },
    NodeSpec {
        kind: NodeKind::Gain,
        inputs: &[
            AUDIO_IN,
            PortSpec {
                id: "gain_in",
                signal: SignalKind::Audio,
                modulation: true,
            },
            PortSpec {
                id: "depth_scale_in",
                signal: SignalKind::Control,
                modulation: false,
            },
        ],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "gain",
                default: 1.0,
                min: 0.0,
                max: 4.0,
            },
            ParameterSpec {
                id: "gain_depth",
                default: 1.0,
                min: 0.0,
                max: 4.0,
            },
        ],
    },
    NodeSpec {
        kind: NodeKind::Output,
        inputs: &[AUDIO_IN],
        outputs: &[],
        parameters: &[],
    },
    NodeSpec {
        kind: NodeKind::Lfo,
        inputs: &[PortSpec {
            id: "frequency_in",
            signal: SignalKind::Audio,
            modulation: true,
        }],
        outputs: &[PortSpec {
            id: "control_out",
            signal: SignalKind::Control,
            modulation: false,
        }],
        parameters: &[
            ParameterSpec {
                id: "frequency",
                default: 1.0,
                min: 0.0,
                max: 20.0,
            },
            ParameterSpec {
                id: "frequency_depth",
                default: 1.0,
                min: 0.0,
                max: 20.0,
            },
        ],
    },
    NodeSpec {
        kind: NodeKind::Tremolo,
        inputs: &[AUDIO_IN],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "rate",
                default: 4.0,
                min: 0.0,
                max: 20.0,
            },
            ParameterSpec {
                id: "level",
                default: 0.5,
                min: 0.0,
                max: 4.0,
            },
            ParameterSpec {
                id: "depth",
                default: 0.25,
                min: 0.0,
                max: 4.0,
            },
        ],
    },
    NodeSpec {
        kind: NodeKind::Pulse,
        inputs: &[
            AUDIO_IN,
            PortSpec {
                id: "intensity_in",
                signal: SignalKind::Audio,
                modulation: true,
            },
        ],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "intensity",
                default: 0.5,
                min: 0.0,
                max: 1.0,
            },
            ParameterSpec {
                id: "level",
                default: 0.5,
                min: 0.0,
                max: 4.0,
            },
        ],
    },
    NodeSpec {
        kind: NodeKind::ControlValue,
        inputs: &[PortSpec {
            id: "value_in",
            signal: SignalKind::Audio,
            modulation: true,
        }],
        outputs: &[PortSpec {
            id: "control_out",
            signal: SignalKind::Control,
            modulation: false,
        }],
        parameters: &[ParameterSpec {
            id: "value",
            default: 0.5,
            min: 0.0,
            max: 1.0,
        }],
    },
    NodeSpec {
        kind: NodeKind::FmVoice,
        inputs: &[],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "frequency",
                default: 440.0,
                min: 0.0,
                max: 10_000.0,
            },
            ParameterSpec {
                id: "brightness",
                default: 0.5,
                min: 0.0,
                max: 1.0,
            },
            ParameterSpec {
                id: "gain",
                default: 0.0,
                min: 0.0,
                max: 1.0,
            },
        ],
    },
    #[cfg(feature = "faust-instruments")]
    NodeSpec {
        kind: NodeKind::Marimba,
        inputs: &[],
        outputs: &[AUDIO_OUT],
        parameters: &[
            ParameterSpec {
                id: "frequency",
                default: 440.0,
                min: 100.0,
                max: 1000.0,
            },
            ParameterSpec {
                id: "gate",
                default: 0.0,
                min: 0.0,
                max: 1.0,
            },
        ],
    },
];

/// Immutable metadata; callers may share it across threads without synchronization.
/// This describes the document contract, not implemented DSP capabilities.
pub fn catalog() -> &'static [NodeSpec] {
    CATALOG
}

impl NodeKind {
    pub fn spec(self) -> &'static NodeSpec {
        match self {
            Self::Oscillator => &CATALOG[0],
            Self::Gain => &CATALOG[1],
            Self::Output => &CATALOG[2],
            Self::Lfo => &CATALOG[3],
            Self::Tremolo => &CATALOG[4],
            Self::Pulse => &CATALOG[5],
            Self::ControlValue => &CATALOG[6],
            Self::FmVoice => &CATALOG[7],
            #[cfg(feature = "faust-instruments")]
            Self::Marimba => &CATALOG[8],
        }
    }
}

/// A serializable node. Missing parameter overrides resolve to catalog defaults.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Node {
    pub id: String,
    pub kind: NodeKind,
    #[serde(default)]
    pub parameters: BTreeMap<String, f64>,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Endpoint {
    pub node: String,
    pub port: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Connection {
    pub from: Endpoint,
    pub to: Endpoint,
    /// Signed normalized modulation amount. Ordinary audio edges require 1.
    #[serde(default = "unity_amount")]
    pub amount: f64,
}

fn unity_amount() -> f64 {
    1.0
}

pub(crate) fn valid_modulation_amount(amount: f64) -> bool {
    (-1.0..=1.0).contains(&amount)
}

/// Editable document, not a validated execution plan. Validate after deserialization
/// and before committing edits or preparing audio. No visual or live DSP state belongs here.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Patch {
    pub schema_version: u32,
    pub nodes: Vec<Node>,
    pub connections: Vec<Connection>,
}

impl Default for Patch {
    fn default() -> Self {
        Self {
            schema_version: PATCH_VERSION,
            nodes: Vec::new(),
            connections: Vec::new(),
        }
    }
}

/// Stable machine-readable error classification; detail is for humans.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    UnsupportedVersion,
    InvalidNodeId,
    DuplicateNode,
    UnknownParameter,
    ParameterOutOfRange,
    UnknownNode,
    UnknownPort,
    SignalMismatch,
    DuplicateConnection,
    OccupiedInput,
    InvalidConnectionAmount,
    Cycle,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct ValidationError {
    pub code: ErrorCode,
    pub detail: String,
}

impl ValidationError {
    fn new(code: ErrorCode, detail: impl Into<String>) -> Self {
        Self {
            code,
            detail: detail.into(),
        }
    }
}

impl std::fmt::Display for ValidationError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.detail)
    }
}

impl std::error::Error for ValidationError {}

impl Patch {
    /// Validates without mutating the document. Returns the first deterministic error.
    /// Empty/disconnected graphs are legal editing states. Initial graph rules permit
    /// one source per ordinary input, multiple modulation sources and no feedback.
    /// Allocates temporary indexes: application thread only, never audio callback.
    pub fn validate(&self) -> Result<(), ValidationError> {
        use ErrorCode::*;
        if self.schema_version != PATCH_VERSION {
            return Err(ValidationError::new(
                UnsupportedVersion,
                "unsupported patch schema",
            ));
        }
        let mut nodes = BTreeMap::new();
        for node in &self.nodes {
            if node.id.trim().is_empty() {
                return Err(ValidationError::new(InvalidNodeId, "empty node ID"));
            }
            if nodes.insert(node.id.as_str(), node.kind).is_some() {
                return Err(ValidationError::new(DuplicateNode, &node.id));
            }
            for (id, value) in &node.parameters {
                let spec = node.kind.spec().parameters.iter().find(|p| p.id == id);
                let spec = spec.ok_or_else(|| ValidationError::new(UnknownParameter, id))?;
                if !value.is_finite() || *value < spec.min || *value > spec.max {
                    return Err(ValidationError::new(ParameterOutOfRange, id));
                }
            }
        }
        let mut edges = BTreeSet::new();
        let mut inputs = BTreeSet::new();
        let mut indegree: BTreeMap<&str, usize> = nodes.keys().map(|&id| (id, 0)).collect();
        let mut outgoing: BTreeMap<&str, Vec<&str>> = BTreeMap::new();
        for edge in &self.connections {
            let from = nodes
                .get(edge.from.node.as_str())
                .ok_or_else(|| ValidationError::new(UnknownNode, &edge.from.node))?;
            let to = nodes
                .get(edge.to.node.as_str())
                .ok_or_else(|| ValidationError::new(UnknownNode, &edge.to.node))?;
            let output = from
                .spec()
                .outputs
                .iter()
                .find(|p| p.id == edge.from.port)
                .ok_or_else(|| ValidationError::new(UnknownPort, &edge.from.port))?;
            let input = to
                .spec()
                .inputs
                .iter()
                .find(|p| p.id == edge.to.port)
                .ok_or_else(|| ValidationError::new(UnknownPort, &edge.to.port))?;
            if output.signal != input.signal
                && !(input.modulation && output.signal == SignalKind::Control)
            {
                return Err(ValidationError::new(SignalMismatch, "incompatible signals"));
            }
            if !edges.insert((&edge.from, &edge.to)) {
                return Err(ValidationError::new(DuplicateConnection, "duplicate edge"));
            }
            if (input.modulation && !valid_modulation_amount(edge.amount))
                || (!input.modulation && edge.amount != 1.0)
            {
                return Err(ValidationError::new(
                    InvalidConnectionAmount,
                    "invalid connection amount",
                ));
            }
            if !input.modulation && !inputs.insert(&edge.to) {
                return Err(ValidationError::new(
                    OccupiedInput,
                    "input already connected",
                ));
            }
            *indegree
                .get_mut(edge.to.node.as_str())
                .expect("validated node") += 1;
            outgoing
                .entry(edge.from.node.as_str())
                .or_default()
                .push(edge.to.node.as_str());
        }
        // Iterative topological validation avoids recursion on deep user graphs.
        let mut ready: Vec<&str> = indegree
            .iter()
            .filter_map(|(&id, &n)| (n == 0).then_some(id))
            .collect();
        let mut visited = 0;
        while let Some(id) = ready.pop() {
            visited += 1;
            for next in outgoing.get(id).into_iter().flatten() {
                let degree = indegree.get_mut(next).expect("validated node");
                *degree -= 1;
                if *degree == 0 {
                    ready.push(next);
                }
            }
        }
        if visited != nodes.len() {
            return Err(ValidationError::new(Cycle, "feedback is not supported yet"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn node(id: &str, kind: NodeKind) -> Node {
        Node {
            id: id.into(),
            kind,
            parameters: BTreeMap::new(),
        }
    }

    fn edge(from: &str, to: &str) -> Connection {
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

    #[test]
    fn valid_patch_round_trips() {
        let patch = Patch {
            nodes: vec![
                node("osc", NodeKind::Oscillator),
                node("out", NodeKind::Output),
            ],
            connections: vec![edge("osc", "out")],
            ..Patch::default()
        };
        let decoded: Patch = serde_json::from_str(&serde_json::to_string(&patch).unwrap()).unwrap();
        assert_eq!(decoded, patch);
        assert!(decoded.validate().is_ok());
    }

    #[test]
    fn rejects_invalid_graphs() {
        let mut patch = Patch {
            nodes: vec![node("a", NodeKind::Gain), node("b", NodeKind::Gain)],
            connections: vec![edge("a", "b"), edge("b", "a")],
            ..Patch::default()
        };
        assert_eq!(patch.validate().unwrap_err().code, ErrorCode::Cycle);
        patch.connections.pop();
        patch.connections.push(edge("missing", "a"));
        assert_eq!(patch.validate().unwrap_err().code, ErrorCode::UnknownNode);
        patch.connections.clear();
        patch.nodes[0].parameters.insert("gain".into(), f64::NAN);
        assert_eq!(
            patch.validate().unwrap_err().code,
            ErrorCode::ParameterOutOfRange
        );
        patch.nodes[0].parameters.clear();
        patch.nodes.push(node("a", NodeKind::Output));
        assert_eq!(patch.validate().unwrap_err().code, ErrorCode::DuplicateNode);
    }
}
