//! Application-thread session ownership and bounded document history.
use crate::edits::{apply_batch, Edit, EditError};
use crate::graph::{catalog, NodeSpec, Patch, ValidationError};
use serde::{Deserialize, Serialize};
use std::collections::VecDeque;

/// A session owns its validated document and history. Callers serialize access.
/// History is bounded by snapshot count, not bytes; never use on the audio thread.
pub struct Session {
    patch: Patch,
    undo: VecDeque<Patch>,
    redo: VecDeque<Patch>,
    history_limit: usize,
}

/// Requests are processed in arrival order by the transport. One batch is one
/// history entry. Queries and rejected/no-op edits do not change history.
#[derive(Debug, Deserialize)]
#[serde(tag = "command", rename_all = "snake_case", deny_unknown_fields)]
pub enum SessionCommand {
    Catalog,
    Snapshot,
    Apply { edits: Vec<Edit> },
    Undo,
    Redo,
}

/// A compact acknowledgement avoids serializing the whole graph for every edit.
#[derive(Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum SessionReply<'a> {
    Catalog { nodes: &'static [NodeSpec] },
    Snapshot { patch: &'a Patch },
    Applied { changed: bool },
    Error { error: EditError },
}

impl Session {
    /// Takes ownership only after validation. A zero limit disables undo history.
    pub fn new(patch: Patch, history_limit: usize) -> Result<Self, ValidationError> {
        patch.validate()?;
        Ok(Self {
            patch,
            undo: VecDeque::new(),
            redo: VecDeque::new(),
            history_limit,
        })
    }

    /// Process one complete JSON request using the same typed commands as the
    /// native application API. Invalid JSON or command shape returns an error
    /// reply without changing the document. Serialization failure is separate.
    /// Call only on the serialized application owner; allocates, performs no IO,
    /// and is not suitable for audio callbacks. The transport owns framing.
    pub fn execute_json(&mut self, request: &str) -> serde_json::Result<String> {
        match serde_json::from_str::<SessionCommand>(request) {
            Ok(command) => serde_json::to_string(&self.execute(command)),
            Err(error) => serde_json::to_string(&serde_json::json!({
                "status": "error",
                "error": {
                    "code": "invalid_request",
                    "detail": error.to_string()
                }
            })),
        }
    }

    /// The borrowed reply cannot outlive this session borrow. No IO is performed.
    pub fn execute(&mut self, command: SessionCommand) -> SessionReply<'_> {
        match command {
            SessionCommand::Catalog => SessionReply::Catalog { nodes: catalog() },
            SessionCommand::Snapshot => SessionReply::Snapshot { patch: &self.patch },
            SessionCommand::Apply { edits } => match apply_batch(&self.patch, &edits) {
                Ok(next) if next == self.patch => SessionReply::Applied { changed: false },
                Ok(next) => {
                    let previous = std::mem::replace(&mut self.patch, next);
                    remember(&mut self.undo, previous, self.history_limit);
                    self.redo.clear();
                    SessionReply::Applied { changed: true }
                }
                Err(error) => SessionReply::Error { error },
            },
            SessionCommand::Undo => SessionReply::Applied {
                changed: move_snapshot(
                    &mut self.patch,
                    &mut self.undo,
                    &mut self.redo,
                    self.history_limit,
                ),
            },
            SessionCommand::Redo => SessionReply::Applied {
                changed: move_snapshot(
                    &mut self.patch,
                    &mut self.redo,
                    &mut self.undo,
                    self.history_limit,
                ),
            },
        }
    }
}

fn remember(history: &mut VecDeque<Patch>, patch: Patch, limit: usize) {
    if limit == 0 {
        return;
    }
    if history.len() == limit {
        history.pop_front();
    }
    history.push_back(patch);
}

fn move_snapshot(
    current: &mut Patch,
    source: &mut VecDeque<Patch>,
    target: &mut VecDeque<Patch>,
    limit: usize,
) -> bool {
    if let Some(next) = source.pop_back() {
        remember(target, std::mem::replace(current, next), limit);
        true
    } else {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::NodeKind;

    fn add(id: &str) -> SessionCommand {
        SessionCommand::Apply {
            edits: vec![Edit::AddNode {
                id: id.into(),
                kind: NodeKind::Oscillator,
            }],
        }
    }

    fn changed(reply: SessionReply<'_>) -> bool {
        matches!(reply, SessionReply::Applied { changed: true })
    }

    #[test]
    fn history_is_bounded_and_new_edit_discards_redo() {
        let mut session = Session::new(Patch::default(), 1).unwrap();
        assert!(changed(session.execute(add("a"))));
        assert!(changed(session.execute(add("b"))));
        assert!(changed(session.execute(SessionCommand::Undo)));
        assert!(!changed(session.execute(SessionCommand::Undo)));
        assert_eq!(session.patch.nodes.len(), 1);
        assert!(changed(session.execute(SessionCommand::Redo)));
        assert_eq!(session.patch.nodes.len(), 2);
        assert!(changed(session.execute(SessionCommand::Undo)));
        assert!(changed(session.execute(add("c"))));
        assert!(!changed(session.execute(SessionCommand::Redo)));
    }

    #[test]
    fn replacing_an_input_is_one_undoable_validated_batch() {
        use crate::graph::{Connection, Endpoint};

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

        let old = edge("a", "out");
        let replacement = edge("b", "out");
        let original = apply_batch(
            &Patch::default(),
            &[
                Edit::AddNode {
                    id: "a".into(),
                    kind: NodeKind::Oscillator,
                },
                Edit::AddNode {
                    id: "b".into(),
                    kind: NodeKind::Oscillator,
                },
                Edit::AddNode {
                    id: "out".into(),
                    kind: NodeKind::Output,
                },
                Edit::Connect {
                    connection: old.clone(),
                },
            ],
        )
        .unwrap();
        let mut session = Session::new(original.clone(), 4).unwrap();
        assert!(matches!(
            session.execute(SessionCommand::Apply {
                edits: vec![
                    Edit::Disconnect {
                        connection: old.clone(),
                    },
                    Edit::Connect {
                        connection: edge("missing", "out"),
                    },
                ],
            }),
            SessionReply::Error { .. }
        ));
        assert_eq!(session.patch, original);
        assert!(!changed(session.execute(SessionCommand::Undo)));
        assert!(changed(session.execute(SessionCommand::Apply {
            edits: vec![
                Edit::Disconnect { connection: old },
                Edit::Connect {
                    connection: replacement.clone(),
                },
            ],
        })));
        assert_eq!(session.patch.connections, vec![replacement.clone()]);
        assert!(changed(session.execute(SessionCommand::Undo)));
        assert_eq!(session.patch, original);
        assert!(changed(session.execute(SessionCommand::Redo)));
        assert_eq!(session.patch.connections, vec![replacement]);
    }

    #[test]
    fn rejected_and_empty_edits_preserve_redo() {
        let mut session = Session::new(Patch::default(), 2).unwrap();
        assert!(changed(session.execute(add("a"))));
        assert!(changed(session.execute(add("b"))));
        assert!(changed(session.execute(SessionCommand::Undo)));
        assert!(matches!(
            session.execute(add("a")),
            SessionReply::Error { .. }
        ));
        assert!(!changed(
            session.execute(SessionCommand::Apply { edits: vec![] })
        ));
        assert!(changed(session.execute(SessionCommand::Redo)));
        assert_eq!(session.patch.nodes.len(), 2);
    }
}
