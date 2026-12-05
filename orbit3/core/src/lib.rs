//! Platform-independent application command boundary.
//! Callers own transport, persistence and presentation; this crate owns command semantics.

mod composite;
pub mod dsp;
pub mod edits;
pub mod graph;
#[cfg(feature = "faust-instruments")]
mod instrument;
pub mod offline;
pub mod playback;
pub mod score;
pub mod session;
pub mod timeline;
pub mod transport;

use serde::{Deserialize, Serialize};

/// Public command schema version, independent of the executable version.
pub const PROTOCOL_VERSION: u32 = 1;

/// A typed request shared by CLI and future embedded clients.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "command", rename_all = "snake_case")]
pub enum Command {
    Info,
}

/// Serializable result; clients must not infer capabilities from package version.
#[derive(Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct EngineInfo {
    pub protocol_version: u32,
    pub engine_version: String,
}

/// Executes a supported command synchronously without IO or shared mutable state.
/// Not a real-time audio callback API: returned strings may allocate.
/// The caller owns the returned value and its serialization.
pub fn execute(command: Command) -> EngineInfo {
    match command {
        Command::Info => EngineInfo {
            protocol_version: PROTOCOL_VERSION,
            engine_version: env!("CARGO_PKG_VERSION").to_owned(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_command_reports_protocol_and_version() {
        let request: Command = serde_json::from_str(r#"{"command":"info"}"#).unwrap();
        let reply = execute(request);
        assert_eq!(reply.protocol_version, 1);
        assert_eq!(reply.engine_version, env!("CARGO_PKG_VERSION"));
        assert_eq!(serde_json::to_value(reply).unwrap()["protocol_version"], 1);
    }

    #[test]
    fn unsupported_commands_are_rejected() {
        assert!(serde_json::from_str::<Command>(r#"{"command":"unknown"}"#).is_err());
    }
}
