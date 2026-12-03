use clap::{Parser, Subcommand};
use orbit_core::edits::{apply_batch, create_patch, list_nodes, Edit};
use orbit_core::graph::Patch;
use orbit_core::{execute, Command};
use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::io::{self, Write};
use std::process::ExitCode;

#[derive(Parser)]
#[command(name = "orbit", version, about = "Orbit 3 headless audio application")]
struct Args {
    #[command(subcommand)]
    command: CliCommand,
}

#[derive(Subcommand)]
enum CliCommand {
    /// Print engine and command protocol versions as JSON.
    Info,
    /// Write an empty patch as JSON.
    Create,
    /// Print the node catalog.
    Nodes,
    /// Validate a patch document.
    Validate {
        patch: PathBuf,
    },
    /// Apply a JSON array of edits, emitting a new patch without modifying input files.
    Batch {
        patch: PathBuf,
        edits: PathBuf,
    },
}

/// Owns the CLI transport only. Core command semantics remain in orbit-core.
/// Success writes one JSON record to stdout; failures use stderr and nonzero exit.
fn run(args: Args, mut output: impl Write) -> Result<(), Box<dyn std::error::Error>> {
    match args.command {
        CliCommand::Info => serde_json::to_writer(&mut output, &execute(Command::Info))?,
        CliCommand::Create => serde_json::to_writer(&mut output, &create_patch())?,
        CliCommand::Nodes => serde_json::to_writer(&mut output, list_nodes())?,
        CliCommand::Validate { patch } => {
            let document: Patch = serde_json::from_reader(BufReader::new(File::open(patch)?))?;
            document.validate()?;
            serde_json::to_writer(&mut output, &serde_json::json!({"valid": true}))?;
        }
        CliCommand::Batch { patch, edits } => {
            let document: Patch = serde_json::from_reader(BufReader::new(File::open(patch)?))?;
            let edits: Vec<Edit> = serde_json::from_reader(BufReader::new(File::open(edits)?))?;
            let result = apply_batch(&document, &edits)?;
            serde_json::to_writer(&mut output, &result)?;
        }
    }
    writeln!(output)?;
    Ok(())
}

fn main() -> ExitCode {
    match run(Args::parse(), io::stdout().lock()) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("{error}");
            ExitCode::FAILURE
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_writes_one_json_record() {
        let mut bytes = Vec::new();
        run(Args::parse_from(["orbit", "info"]), &mut bytes).unwrap();
        let reply: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(reply["protocol_version"], orbit_core::PROTOCOL_VERSION);
        assert!(bytes.ends_with(b"\n"));
    }
}
