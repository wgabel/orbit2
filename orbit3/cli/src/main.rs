use clap::{Parser, Subcommand};
use orbit_core::dsp::Engine;
use orbit_core::edits::{apply_batch, create_patch, list_nodes, Edit};
use orbit_core::graph::Patch;
use orbit_core::offline::{PreparedRender, RenderOptions};
use orbit_core::score::Score;
use orbit_core::session::{Session, SessionCommand};
use orbit_core::timeline::{ParameterEvent, Timeline};
use orbit_core::transport::Transport;
use serde::Deserialize;
use orbit_core::{execute, Command};
use std::fs::File;
use std::io::{self, BufRead, BufReader, BufWriter, Write};
use std::path::PathBuf;
use std::process::ExitCode;
use std::time::Instant;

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
    Validate { patch: PathBuf },
    /// Apply a JSON array of edits, emitting a new patch without modifying input files.
    Batch { patch: PathBuf, edits: PathBuf },
    /// Render a patch to a new mono float WAV file, without an audio device.
    Render {
        patch: PathBuf,
        destination: PathBuf,
        #[arg(long)]
        frames: u64,
        #[arg(long, default_value_t = 48000)]
        sample_rate: u32,
        #[arg(long, default_value_t = 128)]
        block_frames: usize,
        /// Optional JSON array of absolute-frame parameter events.
        #[arg(long, conflicts_with = "score")]
        events: Option<PathBuf>,
        /// Optional beat-based score with explicit note track bindings.
        #[arg(long)]
        score: Option<PathBuf>,
    },
    /// Exercise playback commands and pull audio blocks without a device.
    Playback {
        patch: PathBuf,
        score: PathBuf,
        #[arg(long)]
        frames: u64,
        #[arg(long, default_value_t = 48000)]
        sample_rate: u32,
        #[arg(long, default_value_t = 128)]
        block_frames: usize,
    },
    /// Keep a document in memory and accept newline-delimited JSON commands on stdin.
    Session { patch: Option<PathBuf> },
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
        CliCommand::Render {
            patch,
            destination,
            frames,
            sample_rate,
            block_frames,
            events,
            score,
        } => {
            let document: Patch = serde_json::from_reader(BufReader::new(File::open(patch)?))?;
            let options = RenderOptions {
                sample_rate,
                frames,
                block_frames,
            };
            let started = Instant::now();
            let events: Vec<ParameterEvent> = match (events, score) {
                (Some(path), None) => serde_json::from_reader(BufReader::new(File::open(path)?))?,
                (None, Some(path)) => {
                    let score: Score = serde_json::from_reader(BufReader::new(File::open(path)?))?;
                    score.compile(sample_rate, frames)?
                }
                (None, None) => Vec::new(),
                (Some(_), Some(_)) => return Err("events and score are mutually exclusive".into()),
            };
            let prepared = PreparedRender::with_events(&document, options, &events)?;
            let preparation_seconds = started.elapsed().as_secs_f64();
            let file = File::options()
                .write(true)
                .create_new(true)
                .open(&destination)?;
            let started = Instant::now();
            let result = prepared.write_wav(BufWriter::new(file));
            let report = match result {
                Ok(report) => report,
                Err(error) => {
                    // Only remove a file created by this command, never an existing destination.
                    if let Err(cleanup) = std::fs::remove_file(&destination) {
                        return Err(
                            format!("render failed: {error}; cleanup failed: {cleanup}").into()
                        );
                    }
                    return Err(error.into());
                }
            };
            let render_seconds = started.elapsed().as_secs_f64();
            let audio_seconds = frames as f64 / f64::from(sample_rate);
            serde_json::to_writer(
                &mut output,
                &serde_json::json!({
                    "report": report,
                    "preparation_seconds": preparation_seconds,
                    "render_seconds": render_seconds,
                    "audio_seconds": audio_seconds,
                    "realtime_factor": if render_seconds > 0.0 {
                        Some(audio_seconds / render_seconds)
                    } else {
                        None
                    }
                }),
            )?;
        }
        CliCommand::Playback {
            patch,
            score,
            frames,
            sample_rate,
            block_frames,
        } => {
            if !(1..=8192).contains(&block_frames) {
                return Err("invalid block size".into());
            }
            let patch: Patch = serde_json::from_reader(BufReader::new(File::open(patch)?))?;
            let score: Score = serde_json::from_reader(BufReader::new(File::open(score)?))?;
            let events = score.compile(sample_rate, frames)?;
            let prepare = || {
                let engine = Engine::prepare(&patch, f64::from(sample_rate), block_frames)
                    .map_err(|error| format!("DSP preparation: {error:?}"))?;
                let timeline = Timeline::prepare(engine, &events)
                    .map_err(|error| format!("timeline preparation: {error:?}"))?;
                Ok(Transport::new(timeline, frames)?)
            };
            return run_playback(prepare, block_frames, io::stdin().lock(), output);
        }
        CliCommand::Session { patch } => {
            let document = match patch {
                Some(path) => serde_json::from_reader(BufReader::new(File::open(path)?))?,
                None => create_patch(),
            };
            let mut session = Session::new(document, 100)?;
            return run_session(&mut session, io::stdin().lock(), output);
        }
    }
    writeln!(output)?;
    Ok(())
}

/// Transport contract: one reply per input line, flushed before reading the next.
/// Malformed requests do not end the session; IO failures do. EOF drops the session.
/// The caller must export snapshots explicitly if persistence across process exits is needed.
fn run_session(
    session: &mut Session,
    input: impl BufRead,
    mut output: impl Write,
) -> Result<(), Box<dyn std::error::Error>> {
    for line in input.lines() {
        let line = line?;
        match serde_json::from_str::<SessionCommand>(&line) {
            Ok(command) => serde_json::to_writer(&mut output, &session.execute(command))?,
            Err(error) => serde_json::to_writer(
                &mut output,
                &serde_json::json!({"status": "error", "error": {
                    "code": "invalid_request", "detail": error.to_string()
                }}),
            )?,
        }
        writeln!(output)?;
        output.flush()?;
    }
    Ok(())
}

#[derive(Deserialize)]
#[serde(tag = "command", rename_all = "snake_case", deny_unknown_fields)]
enum PlaybackRequest {
    Status,
    Play,
    Pause,
    Stop,
    Restart,
    Render { frames: usize },
}

/// Headless, manually pulled playback diagnostic. One reply per request;
/// no audio device or wall-clock scheduling. Restart prepares a replacement
/// before retiring the old engine. JSON and analysis stay off audio callbacks.
fn run_playback(
    prepare: impl Fn() -> Result<Transport, Box<dyn std::error::Error>>,
    block_frames: usize,
    input: impl BufRead,
    mut output: impl Write,
) -> Result<(), Box<dyn std::error::Error>> {
    let mut transport = prepare()?;
    let mut samples = vec![0.0_f32; block_frames];
    for line in input.lines() {
        let reply = match serde_json::from_str::<PlaybackRequest>(&line?) {
            Err(error) => serde_json::json!({"error": error.to_string()}),
            Ok(request) => {
                let result = match request {
                    PlaybackRequest::Status => Ok(None),
                    PlaybackRequest::Play => transport.play().map(|()| None),
                    PlaybackRequest::Pause => {
                        transport.pause();
                        Ok(None)
                    }
                    PlaybackRequest::Stop => {
                        transport.stop();
                        Ok(None)
                    }
                    PlaybackRequest::Restart => {
                        match prepare() {
                            Ok(next) => transport = next,
                            Err(error) => {
                                serde_json::to_writer(
                                    &mut output,
                                    &serde_json::json!({"error": error.to_string()}),
                                )?;
                                writeln!(output)?;
                                output.flush()?;
                                continue;
                            }
                        }
                        Ok(None)
                    }
                    PlaybackRequest::Render { frames } => {
                        if let Some(block) = samples.get_mut(..frames) {
                            transport.render(block).map(|advanced| {
                                let peak = block
                                    .iter()
                                    .map(|sample| sample.abs())
                                    .fold(0.0, f32::max);
                                Some(serde_json::json!({
                                    "advanced_frames": advanced,
                                    "peak": peak
                                }))
                            })
                        } else {
                            Err(orbit_core::transport::TransportError::BlockTooLarge)
                        }
                    }
                };
                match result {
                    Ok(render) => serde_json::json!({
                        "status": transport.status(),
                        "render": render
                    }),
                    Err(error) => serde_json::json!({"error": error.to_string()}),
                }
            }
        };
        serde_json::to_writer(&mut output, &reply)?;
        writeln!(output)?;
        output.flush()?;
    }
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
    fn session_recovers_from_invalid_request() {
        let mut session = Session::new(create_patch(), 10).unwrap();
        let input = b"invalid\n{\"command\":\"snapshot\"}\n";
        let mut output = Vec::new();
        run_session(&mut session, &input[..], &mut output).unwrap();
        let replies: Vec<serde_json::Value> = std::str::from_utf8(&output)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(replies.len(), 2);
        assert_eq!(replies[0]["error"]["code"], "invalid_request");
        assert_eq!(replies[1]["status"], "snapshot");
    }

    #[test]
    fn render_creates_wav_and_refuses_existing_destination() {
        let root = std::env::temp_dir().join(format!(
            "orbit-render-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir(&root).unwrap();
        let patch = root.join("patch.json");
        let wav = root.join("audio.wav");
        std::fs::write(&patch, serde_json::to_vec(&create_patch()).unwrap()).unwrap();
        let args = || {
            Args::parse_from([
                "orbit",
                "render",
                patch.to_str().unwrap(),
                wav.to_str().unwrap(),
                "--frames",
                "129",
            ])
        };
        let mut output = Vec::new();
        run(args(), &mut output).unwrap();
        let report: serde_json::Value = serde_json::from_slice(&output).unwrap();
        assert_eq!(report["report"]["frames"], 129);
        let original = std::fs::read(&wav).unwrap();
        assert_eq!(original.len(), 56 + 129 * 4);
        assert!(run(args(), Vec::new()).is_err());
        assert_eq!(std::fs::read(&wav).unwrap(), original);
        let events = root.join("events.json");
        std::fs::write(
            &events,
            r#"[{"frame":0,"node":"missing","parameter":"gain","value":1}]"#,
        )
        .unwrap();
        let invalid_wav = root.join("invalid.wav");
        let invalid = Args::parse_from([
            "orbit",
            "render",
            patch.to_str().unwrap(),
            invalid_wav.to_str().unwrap(),
            "--frames",
            "129",
            "--events",
            events.to_str().unwrap(),
        ]);
        assert!(run(invalid, Vec::new()).is_err());
        assert!(!invalid_wav.exists());
        std::fs::write(&events, "[]").unwrap();
        let valid = Args::parse_from([
            "orbit",
            "render",
            patch.to_str().unwrap(),
            invalid_wav.to_str().unwrap(),
            "--frames",
            "129",
            "--events",
            events.to_str().unwrap(),
        ]);
        run(valid, Vec::new()).unwrap();
        assert_eq!(std::fs::read(invalid_wav).unwrap(), original);
        let score = root.join("score.json");
        std::fs::write(&score, r#"{"bpm":120,"tracks":[]}"#).unwrap();
        let score_wav = root.join("score.wav");
        let score_args = Args::parse_from([
            "orbit",
            "render",
            patch.to_str().unwrap(),
            score_wav.to_str().unwrap(),
            "--frames",
            "129",
            "--score",
            score.to_str().unwrap(),
        ]);
        run(score_args, Vec::new()).unwrap();
        assert_eq!(std::fs::read(&score_wav).unwrap(), original);
        assert!(Args::try_parse_from([
            "orbit",
            "render",
            patch.to_str().unwrap(),
            score_wav.to_str().unwrap(),
            "--frames",
            "129",
            "--score",
            score.to_str().unwrap(),
            "--events",
            events.to_str().unwrap(),
        ])
        .is_err());
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn playback_commands_recover_and_restart_from_zero() {
        let prepare = || {
            let engine = Engine::prepare(&Patch::default(), 48000.0, 4).unwrap();
            let timeline = Timeline::prepare(engine, &[]).unwrap();
            Ok(Transport::new(timeline, 6)?)
        };
        let input = br#"{"command":"play"}
{"command":"render","frames":4}
{"command":"pause"}
{"command":"render","frames":4}
{"command":"render","frames":5}
{"command":"play"}
{"command":"render","frames":4}
{"command":"play"}
{"command":"restart"}
{"command":"status"}
"#;
        let mut output = Vec::new();
        run_playback(prepare, 4, &input[..], &mut output).unwrap();
        let replies: Vec<serde_json::Value> = std::str::from_utf8(&output)
            .unwrap()
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(replies.len(), 10);
        assert_eq!(replies[1]["status"]["frame"], 4);
        assert_eq!(replies[3]["render"]["advanced_frames"], 0);
        assert_eq!(replies[3]["status"]["state"], "paused");
        assert!(replies[4]["error"].is_string());
        assert_eq!(replies[6]["render"]["advanced_frames"], 2);
        assert_eq!(replies[6]["status"]["state"], "finished");
        assert!(replies[7]["error"].is_string());
        assert_eq!(replies[9]["status"]["state"], "ready");
        assert_eq!(replies[9]["status"]["frame"], 0);
    }

    #[test]
    fn info_writes_one_json_record() {
        let mut bytes = Vec::new();
        run(Args::parse_from(["orbit", "info"]), &mut bytes).unwrap();
        let reply: serde_json::Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(reply["protocol_version"], orbit_core::PROTOCOL_VERSION);
        assert!(bytes.ends_with(b"\n"));
    }
}
