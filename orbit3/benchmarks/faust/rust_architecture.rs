// Benchmark-only host. Generated code is isolated from Orbit's hand-written core.
#![allow(dead_code, unused_variables, unused_mut, unused_parens)]
#![allow(non_snake_case, non_camel_case_types, non_upper_case_globals)]

use std::time::Instant;
use num_traits::{cast::FromPrimitive, float::Float};

type F32 = f32;
type F64 = f64;

#[derive(Clone, Copy)]
pub struct ParamIndex(pub i32);

pub trait Meta {
    fn declare(&mut self, key: &str, value: &str);
}

// Host interface expected by Faust's generated metadata methods. No UI is
// instantiated in this benchmark: the voice accepts audio-rate inputs.
pub trait UI<T> {
    fn open_tab_box(&mut self, label: &str);
    fn open_horizontal_box(&mut self, label: &str);
    fn open_vertical_box(&mut self, label: &str);
    fn close_box(&mut self);
    fn add_button(&mut self, label: &str, param: ParamIndex);
    fn add_check_button(&mut self, label: &str, param: ParamIndex);
    fn add_vertical_slider(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_horizontal_slider(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_num_entry(&mut self, label: &str, param: ParamIndex, init: T, min: T, max: T, step: T);
    fn add_horizontal_bargraph(&mut self, label: &str, param: ParamIndex, min: T, max: T);
    fn add_vertical_bargraph(&mut self, label: &str, param: ParamIndex, min: T, max: T);
    fn declare(&mut self, param: Option<ParamIndex>, key: &str, value: &str);
}

<<includeIntrinsic>>
<<includeclass>>

const RATE: i32 = 48_000;
const FRAMES: usize = 128;
const WARMUP: usize = 256;
const BLOCKS: usize = 10_000;

struct Voice {
    dsp: Box<BenchmarkVoice>,
    frequency: [f32; FRAMES],
    gain: [f32; FRAMES],
    scratch: [f32; FRAMES],
}

impl Voice {
    fn new(index: usize, count: usize) -> Self {
        let mut dsp = Box::new(BenchmarkVoice::new());
        dsp.init(RATE);
        assert_eq!(dsp.get_num_inputs(), 2);
        assert_eq!(dsp.get_num_outputs(), 1);
        Self {
            dsp,
            frequency: [220.0 + 17.0 * index as f32; FRAMES],
            gain: [0.5 / count as f32; FRAMES],
            scratch: [0.0; FRAMES],
        }
    }

    fn mix_into(&mut self, output: &mut [f32; FRAMES]) {
        self.dsp.compute(FRAMES, &[&self.frequency[..], &self.gain[..]], &mut [&mut self.scratch[..]]);
        for (sum, sample) in output.iter_mut().zip(self.scratch.iter()) {
            *sum += sample;
        }
    }
}

fn render(voices: &mut [Voice], output: &mut [f32; FRAMES]) {
    output.fill(0.0);
    for voice in voices {
        voice.mix_into(output);
    }
}

fn main() {
    let count: usize = std::env::args().nth(1).unwrap().parse().unwrap();
    assert!(matches!(count, 1 | 32));
    let mut voices: Vec<_> = (0..count).map(|i| Voice::new(i, count)).collect();
    let mut output = [0.0; FRAMES];
    let mut timings = Vec::with_capacity(BLOCKS);
    for _ in 0..WARMUP {
        render(&mut voices, &mut output);
    }
    let mut energy = 0.0_f64;
    let mut peak = 0.0_f64;
    for _ in 0..BLOCKS {
        let start = Instant::now();
        render(&mut voices, std::hint::black_box(&mut output));
        timings.push(start.elapsed().as_secs_f64() * 1e9);
        for sample in output {
            let sample = f64::from(sample);
            assert!(sample.is_finite());
            energy += sample * sample;
            peak = peak.max(sample.abs());
        }
    }
    let mean = timings.iter().sum::<f64>() / BLOCKS as f64;
    timings.sort_by(f64::total_cmp);
    let deadline = FRAMES as f64 / f64::from(RATE) * 1e9;
    println!("{}", serde_json::json!({
        "backend": "faust_rust_voice", "voices": count, "sample_rate": RATE,
        "frames": FRAMES, "blocks": BLOCKS, "mean_ns": mean,
        "p95_ns": timings[BLOCKS * 95 / 100 - 1],
        "p99_ns": timings[BLOCKS * 99 / 100 - 1], "max_ns": timings[BLOCKS - 1],
        "deadline_ns": deadline,
        "deadline_misses": timings.iter().filter(|&&t| t > deadline).count(),
        "rms": (energy / (BLOCKS * FRAMES) as f64).sqrt(), "peak": peak
    }));
}
