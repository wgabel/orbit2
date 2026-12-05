//! Windows WASAPI playback probe. Audio processing uses the production core.
use clap::Parser;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SizedSample};
use orbit_core::dsp::Engine;
use orbit_core::graph::Patch;
use orbit_core::playback::{
    channel, PlaybackAck, PlaybackCommand, PlaybackController, PlaybackRenderer,
};
use orbit_core::score::Score;
use orbit_core::timeline::Timeline;
use orbit_core::transport::Transport;
use orbit_stress_common::workload;
use std::error::Error;
use std::fs::File;
use std::io::BufReader;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering::Relaxed};
use std::sync::Arc;
use std::time::{Duration, Instant};

const CHUNK: usize = 128;
const BUCKET_NS: u64 = 10_000;
const BUCKETS: usize = 1001;

#[derive(Parser)]
struct Options {
    /// Playback duration; start with low speaker volume.
    #[arg(long, default_value_t = 10, value_parser = clap::value_parser!(u32).range(1..=1800))]
    seconds: u32,
    /// Number of independent oscillator/gain/output chains.
    #[arg(long, default_value_t = 32, value_parser = clap::value_parser!(u32).range(1..=512))]
    voices: u32,
    /// Request a fixed device buffer; otherwise use the device default.
    #[arg(long, value_parser = clap::value_parser!(u32).range(16..=8192))]
    buffer_frames: Option<u32>,
    /// Play a patch and score instead of the synthetic stress workload.
    #[arg(long, requires = "score")]
    patch: Option<PathBuf>,
    #[arg(long, requires = "patch")]
    score: Option<PathBuf>,
    /// Pause for 250 ms halfway through the score, then resume.
    #[arg(long, requires = "score")]
    exercise_controls: bool,
}

/// The same device adapter accepts either the original stress engine or
/// a prepared finite score. The callback exclusively owns the selected source.
enum Source {
    Stress(Engine),
    Scheduled(PlaybackRenderer),
}

impl Source {
    fn render(&mut self, mono: &mut [f32]) -> Option<usize> {
        match self {
            Self::Stress(engine) => engine.render(mono).ok().map(|()| mono.len()),
            Self::Scheduled(audio) => audio.render(mono).ok(),
        }
    }
}

/// Converts mono engine output to the device's interleaved channel format.
/// All scratch storage is prepared before playback. On error, silence the
/// entire supplied buffer; the caller records the error without logging.
fn render<T: Sample + FromSample<f32>>(
    source: &mut Source,
    scratch: &mut [f32; CHUNK],
    output: &mut [T],
    channels: usize,
) -> Option<usize> {
    if channels == 0 || !output.len().is_multiple_of(channels) {
        output.fill(T::from_sample(0.0));
        return None;
    }
    let mut advanced = 0;
    for chunk in output.chunks_mut(CHUNK * channels) {
        let frames = chunk.len() / channels;
        let Some(count) = source.render(&mut scratch[..frames]) else {
            output.fill(T::from_sample(0.0));
            return None;
        };
        advanced += count;
        for (frame, sample) in chunk.chunks_exact_mut(channels).zip(&scratch[..frames]) {
            frame.fill(T::from_sample(*sample));
        }
    }
    Some(advanced)
}

/// Bounded counters shared with the reporting thread. Only atomic updates
/// happen during playback; reporting occurs after stopping and joining WASAPI.
struct Stats {
    callbacks: AtomicU64,
    frames: AtomicU64,
    musical_frames: AtomicU64,
    min_frames: AtomicU64,
    max_frames: AtomicU64,
    total_ns: AtomicU64,
    max_ns: AtomicU64,
    deadline_misses: AtomicU64,
    render_errors: AtomicU64,
    stream_errors: AtomicU64,
    delay_count: AtomicU64,
    delay_total_ns: AtomicU64,
    delay_max_ns: AtomicU64,
    histogram: Vec<AtomicU64>,
}

impl Stats {
    fn new() -> Self {
        Self {
            callbacks: 0.into(),
            frames: 0.into(),
            musical_frames: 0.into(),
            min_frames: u64::MAX.into(),
            max_frames: 0.into(),
            total_ns: 0.into(),
            max_ns: 0.into(),
            deadline_misses: 0.into(),
            render_errors: 0.into(),
            stream_errors: 0.into(),
            delay_count: 0.into(),
            delay_total_ns: 0.into(),
            delay_max_ns: 0.into(),
            histogram: (0..BUCKETS).map(|_| AtomicU64::new(0)).collect(),
        }
    }

    fn record(&self, frames: u64, rate: u32, elapsed_ns: u64, ok: bool, delay: Option<u64>) {
        self.callbacks.fetch_add(1, Relaxed);
        self.frames.fetch_add(frames, Relaxed);
        self.min_frames.fetch_min(frames, Relaxed);
        self.max_frames.fetch_max(frames, Relaxed);
        self.total_ns.fetch_add(elapsed_ns, Relaxed);
        self.max_ns.fetch_max(elapsed_ns, Relaxed);
        if u128::from(elapsed_ns) * u128::from(rate) > u128::from(frames) * 1_000_000_000 {
            self.deadline_misses.fetch_add(1, Relaxed);
        }
        if !ok {
            self.render_errors.fetch_add(1, Relaxed);
        }
        let bucket = (elapsed_ns / BUCKET_NS).min((BUCKETS - 1) as u64) as usize;
        self.histogram[bucket].fetch_add(1, Relaxed);
        if let Some(ns) = delay {
            self.delay_count.fetch_add(1, Relaxed);
            self.delay_total_ns.fetch_add(ns, Relaxed);
            self.delay_max_ns.fetch_max(ns, Relaxed);
        }
    }

    fn percentile_upper_ns(&self, percentile: u64) -> Option<u64> {
        let count = self.callbacks.load(Relaxed);
        if count == 0 {
            return None;
        }
        let rank = (count * percentile).div_ceil(100);
        let mut cumulative = 0;
        for (index, bucket) in self.histogram.iter().enumerate() {
            cumulative += bucket.load(Relaxed);
            if cumulative >= rank {
                return Some(if index == BUCKETS - 1 {
                    self.max_ns.load(Relaxed)
                } else {
                    ((index as u64 + 1) * BUCKET_NS).min(self.max_ns.load(Relaxed))
                });
            }
        }
        None
    }

    fn report(&self) -> serde_json::Value {
        let count = self.callbacks.load(Relaxed);
        let delays = self.delay_count.load(Relaxed);
        serde_json::json!({
            "callbacks": count,
            "frames": self.frames.load(Relaxed),
            "musical_frames": self.musical_frames.load(Relaxed),
            "min_callback_frames": (count > 0).then(|| self.min_frames.load(Relaxed)),
            "max_callback_frames": self.max_frames.load(Relaxed),
            "mean_callback_ns": (count > 0).then(|| self.total_ns.load(Relaxed) as f64 / count as f64),
            "p95_callback_upper_ns": self.percentile_upper_ns(95),
            "p99_callback_upper_ns": self.percentile_upper_ns(99),
            "max_callback_ns": self.max_ns.load(Relaxed),
            "processing_budget_misses": self.deadline_misses.load(Relaxed),
            "render_errors": self.render_errors.load(Relaxed),
            "stream_errors": self.stream_errors.load(Relaxed),
            "estimated_callback_to_playback_mean_ns": (delays > 0).then(|| self.delay_total_ns.load(Relaxed) as f64 / delays as f64),
            "estimated_callback_to_playback_max_ns": (delays > 0).then(|| self.delay_max_ns.load(Relaxed)),
            "hardware_underruns": null
        })
    }
}

/// Control-thread only. Wait for callback acknowledgement with a bounded
/// timeout; the audio owner never waits for the application.
fn command(
    control: &mut PlaybackController,
    request: PlaybackCommand,
) -> Result<(), Box<dyn Error>> {
    control
        .submit(request)
        .map_err(|_| "playback mailbox busy")?;
    let started = Instant::now();
    loop {
        match control.poll_ack() {
            Some(PlaybackAck::Applied) => return Ok(()),
            Some(PlaybackAck::RestartRequired) => return Err("restart required".into()),
            None if started.elapsed() >= Duration::from_secs(3) => {
                return Err("audio command acknowledgement timed out".into())
            }
            None => std::thread::sleep(Duration::from_millis(5)),
        }
    }
}

/// Observe generated musical frames, never assume wall time equals sample
/// position. Device errors and a bounded deadline terminate the diagnostic.
fn wait_for_frames(stats: &Stats, target: u64, deadline: Instant) -> Result<(), Box<dyn Error>> {
    while stats.musical_frames.load(Relaxed) < target {
        if stats.render_errors.load(Relaxed) > 0 || stats.stream_errors.load(Relaxed) > 0 {
            return Err("audio stream failed".into());
        }
        if Instant::now() >= deadline {
            return Err("score playback timed out".into());
        }
        std::thread::sleep(Duration::from_millis(5));
    }
    Ok(())
}

fn play<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    options: &Options,
    stats: &Arc<Stats>,
) -> Result<(), Box<dyn Error>> {
    let rate = config.sample_rate.0;
    let channels = usize::from(config.channels);
    let duration_frames = u64::from(rate) * u64::from(options.seconds);
    let (mut source, mut control) = match (&options.patch, &options.score) {
        (Some(patch), Some(score)) => {
            let patch: Patch = serde_json::from_reader(BufReader::new(File::open(patch)?))?;
            let score: Score = serde_json::from_reader(BufReader::new(File::open(score)?))?;
            let events = score.compile(rate, duration_frames)?;
            let engine = Engine::prepare(&patch, f64::from(rate), CHUNK)
                .map_err(|error| format!("engine preparation: {error:?}"))?;
            let timeline = Timeline::prepare(engine, &events)
                .map_err(|error| format!("timeline preparation: {error:?}"))?;
            let (control, renderer) = channel(Transport::new(timeline, duration_frames)?);
            (Source::Scheduled(renderer), Some(control))
        }
        (None, None) => {
            let engine = Engine::prepare(&workload(options.voices), f64::from(rate), CHUNK)
                .map_err(|error| format!("engine preparation: {error:?}"))?;
            (Source::Stress(engine), None)
        }
        _ => return Err("patch and score must be supplied together".into()),
    };
    let mut scratch = [0.0; CHUNK];
    let callback_stats = Arc::clone(stats);
    let error_stats = Arc::clone(stats);
    let stream = device.build_output_stream(
        config,
        move |output: &mut [T], info: &cpal::OutputCallbackInfo| {
            let start = Instant::now();
            let advanced = render(&mut source, &mut scratch, output, channels);
            let elapsed = start.elapsed().as_nanos() as u64;
            if let Some(frames) = advanced {
                callback_stats
                    .musical_frames
                    .fetch_add(frames as u64, Relaxed);
            }
            let timestamp = info.timestamp();
            let delay = timestamp.playback.duration_since(&timestamp.callback);
            callback_stats.record(
                (output.len() / channels) as u64,
                rate,
                elapsed,
                advanced.is_some(),
                delay.map(|value| value.as_nanos() as u64),
            );
        },
        move |_| {
            error_stats.stream_errors.fetch_add(1, Relaxed);
        },
        None,
    )?;
    stream.play()?;
    // Always drop the stream before retiring the control endpoint, including
    // command rejection, timeout or device error.
    let result = if let Some(control) = &mut control {
        (|| {
            command(control, PlaybackCommand::Play)?;
            let deadline = Instant::now() + Duration::from_secs(u64::from(options.seconds) + 10);
            if options.exercise_controls {
                wait_for_frames(stats, duration_frames / 2, deadline)?;
                command(control, PlaybackCommand::Pause)?;
                std::thread::sleep(Duration::from_millis(250));
                command(control, PlaybackCommand::Play)?;
            }
            wait_for_frames(stats, duration_frames, deadline)?;
            command(control, PlaybackCommand::Stop)?;
            // Allow already submitted frames to reach the device. This is
            // only a grace period, not proof of acoustic playback completion.
            std::thread::sleep(Duration::from_millis(250));
            Ok(())
        })()
    } else {
        std::thread::sleep(Duration::from_secs(u64::from(options.seconds)));
        Ok(())
    };
    drop(stream);
    result
}

fn main() -> Result<(), Box<dyn Error>> {
    let options = Options::parse();
    let host = cpal::host_from_id(cpal::HostId::Wasapi)?;
    let device = host
        .default_output_device()
        .ok_or("no default WASAPI output")?;
    let supported = device.default_output_config()?;
    let format = supported.sample_format();
    let mut config: cpal::StreamConfig = supported.into();
    if let Some(frames) = options.buffer_frames {
        config.buffer_size = cpal::BufferSize::Fixed(frames);
    }
    if config.channels == 0 {
        return Err("invalid device channel count".into());
    }
    let stats = Arc::new(Stats::new());
    eprintln!("Start at low speaker volume; custom patches may be loud.");
    let started = Instant::now();
    match format {
        cpal::SampleFormat::F32 => play::<f32>(&device, &config, &options, &stats)?,
        cpal::SampleFormat::I16 => play::<i16>(&device, &config, &options, &stats)?,
        cpal::SampleFormat::U16 => play::<u16>(&device, &config, &options, &stats)?,
        cpal::SampleFormat::I32 => play::<i32>(&device, &config, &options, &stats)?,
        _ => return Err(format!("unsupported device sample format: {format:?}").into()),
    }
    println!(
        "{}",
        serde_json::json!({
        "backend": "wasapi_shared_cpal",
        "sine_algorithm": "fixed_point_table",
        "execution_mode": "fused_chains",
        "buffer_mode": "reuse",
        "device": device.name()?,
        "sample_rate": config.sample_rate.0,
        "channels": config.channels,
        "format": format!("{format:?}"),
        "requested_seconds": options.seconds,
        "requested_buffer_frames": options.buffer_frames,
        "mode": if options.score.is_some() { "scheduled_score" } else { "stress" },
        "exercise_controls": options.exercise_controls,
        "voices": options.score.is_none().then_some(options.voices),
        "elapsed_seconds_including_setup": started.elapsed().as_secs_f64(),
        "stats": stats.report()
        })
    );
    if stats.callbacks.load(Relaxed) == 0
        || stats.render_errors.load(Relaxed) > 0
        || stats.stream_errors.load(Relaxed) > 0
    {
        return Err("playback was not successful; inspect JSON report".into());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn interleaves_variable_callback_sizes_without_losing_samples() {
        let patch = workload(4);
        let mut source = Source::Stress(Engine::prepare(&patch, 48000.0, CHUNK).unwrap());
        let mut reference = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut expected = [0.0; 257];
        reference.render(&mut expected).unwrap();
        let mut scratch = [0.0; CHUNK];
        let mut stereo = [0.0_f32; 514];
        assert_eq!(render(&mut source, &mut scratch, &mut stereo, 2), Some(257));
        for (frame, sample) in stereo.as_chunks::<2>().0.iter().zip(expected) {
            assert_eq!(*frame, [sample, sample]);
        }
    }

    #[test]
    fn scheduled_source_preserves_samples_through_pause_and_device_tail() {
        let patch = workload(4);
        let events = [];
        let mut reference = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut expected = [0.0; 257];
        reference.render(&mut expected).unwrap();
        let engine = Engine::prepare(&patch, 48000.0, CHUNK).unwrap();
        let timeline = Timeline::prepare(engine, &events).unwrap();
        let (mut control, renderer) = channel(Transport::new(timeline, 257).unwrap());
        let mut source = Source::Scheduled(renderer);
        let mut scratch = [0.0; CHUNK];
        let mut stereo = [42.0_f32; 520];

        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(
            render(&mut source, &mut scratch, &mut stereo[..254], 2),
            Some(127)
        );
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        for (frame, sample) in stereo[..254]
            .as_chunks::<2>()
            .0
            .iter()
            .zip(&expected[..127])
        {
            assert_eq!(*frame, [*sample, *sample]);
        }
        control.submit(PlaybackCommand::Pause).unwrap();
        assert_eq!(render(&mut source, &mut scratch, &mut stereo, 2), Some(0));
        assert_eq!(stereo, [0.0; 520]);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));

        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(render(&mut source, &mut scratch, &mut stereo, 2), Some(130));
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        for (frame, sample) in stereo[..260]
            .as_chunks::<2>()
            .0
            .iter()
            .zip(&expected[127..])
        {
            assert_eq!(*frame, [*sample, *sample]);
        }
        assert_eq!(stereo[260..], [0.0; 260]);
    }

    #[test]
    fn counters_distinguish_processing_overruns_from_stream_errors() {
        let stats = Stats::new();
        stats.record(48, 48000, 50_000, true, Some(100_000));
        stats.record(48, 48000, 2_000_000, false, None);
        assert_eq!(stats.deadline_misses.load(Relaxed), 1);
        assert_eq!(stats.render_errors.load(Relaxed), 1);
        assert_eq!(stats.stream_errors.load(Relaxed), 0);
        assert_eq!(stats.percentile_upper_ns(99), Some(2_000_000));
    }
}
