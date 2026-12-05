//! Transactional document commands. No file IO, UI state or audio-thread work.
use crate::graph::{
    catalog, Connection, Endpoint, Node, NodeKind, NodeSpec, Patch, ValidationError,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Commands operate on a caller-owned patch snapshot. A batch either succeeds
/// completely or leaves the original document unchanged.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case", deny_unknown_fields)]
pub enum Edit {
    AddNode {
        id: String,
        kind: NodeKind,
    },
    RemoveNode {
        id: String,
    },
    SetParameter {
        node: String,
        parameter: String,
        value: f64,
    },
    Connect {
        connection: Connection,
    },
    Disconnect {
        connection: Connection,
    },
    SetConnectionAmount {
        from: Endpoint,
        to: Endpoint,
        amount: f64,
    },
}

/// Stable error codes for command failures, including graph validation failures.
#[derive(Debug, Serialize)]
#[serde(tag = "code", content = "detail", rename_all = "snake_case")]
pub enum EditError {
    UnknownNode(String),
    UnknownConnection,
    InvalidGraph(ValidationError),
}

impl std::fmt::Display for EditError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::UnknownNode(id) => write!(f, "unknown node: {id}"),
            Self::UnknownConnection => f.write_str("unknown connection"),
            Self::InvalidGraph(error) => error.fmt(f),
        }
    }
}

impl std::error::Error for EditError {}

/// Returns a new empty document without allocating an execution graph.
pub fn create_patch() -> Patch {
    Patch::default()
}

/// Returns shared immutable metadata. No node instances are created.
pub fn list_nodes() -> &'static [NodeSpec] {
    catalog()
}

/// Applies edits to a private snapshot and validates the result.
/// The input must already be valid. A failed operation never changes it.
/// Intended for application/control threads; cloning and validation allocate.
pub fn apply_batch(patch: &Patch, edits: &[Edit]) -> Result<Patch, EditError> {
    patch.validate().map_err(EditError::InvalidGraph)?;
    let mut next = patch.clone();
    for edit in edits {
        apply_edit(&mut next, edit)?;
        next.validate().map_err(EditError::InvalidGraph)?;
    }
    Ok(next)
}

fn apply_edit(patch: &mut Patch, edit: &Edit) -> Result<(), EditError> {
    match edit {
        Edit::AddNode { id, kind } => patch.nodes.push(Node {
            id: id.clone(),
            kind: *kind,
            parameters: BTreeMap::new(),
        }),
        Edit::RemoveNode { id } => {
            let index = patch
                .nodes
                .iter()
                .position(|node| node.id == *id)
                .ok_or_else(|| EditError::UnknownNode(id.clone()))?;
            patch.nodes.remove(index);
            patch
                .connections
                .retain(|edge| edge.from.node != *id && edge.to.node != *id);
        }
        Edit::SetParameter {
            node,
            parameter,
            value,
        } => {
            let target = patch
                .nodes
                .iter_mut()
                .find(|candidate| candidate.id == *node)
                .ok_or_else(|| EditError::UnknownNode(node.clone()))?;
            target.parameters.insert(parameter.clone(), *value);
        }
        Edit::Connect { connection } => patch.connections.push(connection.clone()),
        Edit::Disconnect { connection } => {
            let index = patch
                .connections
                .iter()
                .position(|candidate| {
                    candidate.from == connection.from && candidate.to == connection.to
                })
                .ok_or(EditError::UnknownConnection)?;
            patch.connections.remove(index);
        }
        Edit::SetConnectionAmount { from, to, amount } => {
            let target = patch
                .connections
                .iter_mut()
                .find(|edge| edge.from == *from && edge.to == *to)
                .ok_or(EditError::UnknownConnection)?;
            target.amount = *amount;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::Endpoint;

    fn add(id: &str, kind: NodeKind) -> Edit {
        Edit::AddNode {
            id: id.into(),
            kind,
        }
    }

    fn connection() -> Connection {
        Connection {
            amount: 1.0,
            from: Endpoint {
                node: "osc".into(),
                port: "audio_out".into(),
            },
            to: Endpoint {
                node: "out".into(),
                port: "audio_in".into(),
            },
        }
    }

    #[test]
    fn batch_builds_and_removes_connected_nodes() {
        let empty = create_patch();
        let edits = [
            add("osc", NodeKind::Oscillator),
            add("out", NodeKind::Output),
            Edit::SetParameter {
                node: "osc".into(),
                parameter: "frequency".into(),
                value: 110.0,
            },
            Edit::Connect {
                connection: connection(),
            },
        ];
        let patch = apply_batch(&empty, &edits).unwrap();
        assert_eq!(patch.nodes[0].parameters["frequency"], 110.0);
        assert_eq!(patch.connections.len(), 1);
        assert!(empty.nodes.is_empty());
        let next = apply_batch(&patch, &[Edit::RemoveNode { id: "osc".into() }]).unwrap();
        assert_eq!(next.nodes.len(), 1);
        assert!(next.connections.is_empty());
    }

    #[test]
    fn connection_amounts_validate_and_disconnect_by_identity() {
        let mut patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"a","kind":"oscillator"},
                    {"id":"b","kind":"oscillator"},
                    {"id":"carrier","kind":"oscillator"},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"a","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"}},
                    {"from":{"node":"b","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"},"amount":-0.25},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        patch.validate().unwrap();
        let edge = patch.connections[0].clone();
        let edit = |amount| Edit::SetConnectionAmount {
            from: edge.from.clone(),
            to: edge.to.clone(),
            amount,
        };
        assert!(apply_batch(&patch, &[edit(1.1)]).is_err());
        assert_eq!(patch.connections[0].amount, 1.0);
        patch = apply_batch(&patch, &[edit(-0.5)]).unwrap();
        assert_eq!(patch.connections[0].amount, -0.5);
        assert_eq!(patch.connections[1].amount, -0.25);
        let next = apply_batch(&patch, &[Edit::Disconnect { connection: edge }]).unwrap();
        assert_eq!(next.connections.len(), 2);
        let mut invalid = patch.clone();
        invalid.connections[2].amount = 0.5;
        assert!(invalid.validate().is_err());
        invalid = patch;
        invalid.connections.push(invalid.connections[0].clone());
        assert!(invalid.validate().is_err());
    }

    #[test]
    fn failed_batch_preserves_original_snapshot() {
        let original = create_patch();
        let edits = [
            add("osc", NodeKind::Oscillator),
            add("osc", NodeKind::Output),
        ];
        assert!(apply_batch(&original, &edits).is_err());
        assert_eq!(original, create_patch());
    }
}
