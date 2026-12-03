use clap::{Parser, Subcommand};
use orbit_core::{execute, Command};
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
}

/// Owns the CLI transport only. Core command semantics remain in orbit-core.
/// Success writes one JSON record to stdout; failures use stderr and nonzero exit.
fn run(args: Args, mut output: impl Write) -> Result<(), Box<dyn std::error::Error>> {
    let command = match args.command {
        CliCommand::Info => Command::Info,
    };
    serde_json::to_writer(&mut output, &execute(command))?;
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
