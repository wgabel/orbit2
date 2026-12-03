//! Windows WASAPI playback probe. Audio processing uses the production core.
use clap::Parser;
use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, Sample, SizedSample};
use orbit_core::dsp::Engine;
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use std::collections::BTreeMap;
use std::error::Error;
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
}

fn workload(voices: u32) -> Patch {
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

/// Converts mono engine output to the device's interleaved channel format.
/// All scratch storage is prepared before playback. On error, silence the
/// entire supplied buffer; the caller records the error without logging.
fn render<T: Sample + FromSample<f32>>(
    engine: &mut Engine,
    scratch: &mut [f32; CHUNK],
    output: &mut [T],
    channels: usize,
) -> bool {
    if channels == 0 || !output.len().is_multiple_of(channels) {
        output.fill(T::from_sample(0.0));
        return false;
    }
    for chunk in output.chunks_mut(CHUNK * channels) {
        let frames = chunk.len() / channels;
        if engine.render(&mut scratch[..frames]).is_err() {
            output.fill(T::from_sample(0.0));
            return false;
        }
        for (frame, sample) in chunk.chunks_exact_mut(channels).zip(&scratch[..frames]) {
            frame.fill(T::from_sample(*sample));
        }
    }
    true
}

/// Bounded counters shared with the reporting thread. Only atomic updates
/// happen during playback; reporting occurs after stopping and joining WASAPI.
struct Stats {
    callbacks: AtomicU64,
    frames: AtomicU64,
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

fn play<T: SizedSample + FromSample<f32>>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    options: &Options,
    stats: &Arc<Stats>,
) -> Result<(), Box<dyn Error>> {
    let rate = config.sample_rate.0;
    let channels = usize::from(config.channels);
    let mut engine = Engine::prepare(&workload(options.voices), f64::from(rate), CHUNK)
        .map_err(|error| format!("engine preparation: {error:?}"))?;
    let mut scratch = [0.0; CHUNK];
    let callback_stats = Arc::clone(stats);
    let error_stats = Arc::clone(stats);
    let stream = device.build_output_stream(
        config,
        move |output: &mut [T], info: &cpal::OutputCallbackInfo| {
            let start = Instant::now();
            let ok = render(&mut engine, &mut scratch, output, channels);
            let elapsed = start.elapsed().as_nanos() as u64;
            let timestamp = info.timestamp();
            let delay = timestamp.playback.duration_since(&timestamp.callback);
            callback_stats.record(
                (output.len() / channels) as u64,
                rate,
                elapsed,
                ok,
                delay.map(|value| value.as_nanos() as u64),
            );
        },
        move |_| {
            error_stats.stream_errors.fetch_add(1, Relaxed);
        },
        None,
    )?;
    stream.play()?;
    std::thread::sleep(Duration::from_secs(u64::from(options.seconds)));
    drop(stream);
    Ok(())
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
    eprintln!("Playing a quiet test tone; lower speaker volume if needed.");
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
        "device": device.name()?,
        "sample_rate": config.sample_rate.0,
        "channels": config.channels,
        "format": format!("{format:?}"),
        "requested_seconds": options.seconds,
        "requested_buffer_frames": options.buffer_frames,
        "voices": options.voices,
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
        let mut engine = Engine::prepare(&patch, 48000.0, CHUNK).unwrap();
        let mut reference = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut expected = [0.0; 257];
        reference.render(&mut expected).unwrap();
        let mut scratch = [0.0; CHUNK];
        let mut stereo = [0.0_f32; 514];
        assert!(render(&mut engine, &mut scratch, &mut stereo, 2));
        for (frame, sample) in stereo.chunks_exact(2).zip(expected) {
            assert_eq!(frame, [sample, sample]);
        }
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
