//! Full-duration offline export checkpoint without a huge file artifact.
//! Uses the real WAV encoding path and a constant-memory counting writer.
use orbit_core::graph::{Connection, Endpoint, Node, NodeKind, Patch};
use orbit_core::offline::{PreparedRender, RenderOptions};
use std::collections::BTreeMap;
use std::io::{self, Write};
use std::time::Instant;

const RATE: u32 = 48_000;
const BLOCK: usize = 128;
const VOICES: usize = 8;
const HEADER: usize = 56;
const TOTAL_GAIN: f64 = 0.4;

fn workload() -> Patch {
    let mut patch = Patch::default();
    for i in 0..VOICES {
        let ids = [format!("osc{i}"), format!("gain{i}"), format!("out{i}")];
        patch.nodes.extend([
            Node {
                id: ids[0].clone(),
                kind: NodeKind::Oscillator,
                parameters: BTreeMap::from([("frequency".into(), 220.0 + 17.0 * i as f64)]),
            },
            Node {
                id: ids[1].clone(),
                kind: NodeKind::Gain,
                parameters: BTreeMap::from([("gain".into(), TOTAL_GAIN / VOICES as f64)]),
            },
            Node {
                id: ids[2].clone(),
                kind: NodeKind::Output,
                parameters: BTreeMap::new(),
            },
        ]);
        for pair in ids.windows(2) {
            patch.connections.push(Connection {
                amount: 1.0,
                from: Endpoint {
                    node: pair[0].clone(),
                    port: "audio_out".into(),
                },
                to: Endpoint {
                    node: pair[1].clone(),
                    port: "audio_in".into(),
                },
            });
        }
    }
    patch
}

/// Retains only the WAV header and byte counts, never audio blocks.
/// Observe the entire input slice so the benchmark includes sample encoding.
struct CountingWriter {
    header: [u8; HEADER],
    bytes: u64,
    largest_write: usize,
}

impl Write for CountingWriter {
    #[inline(never)]
    fn write(&mut self, data: &[u8]) -> io::Result<usize> {
        let data = std::hint::black_box(data);
        if self.bytes < HEADER as u64 {
            let start = self.bytes as usize;
            let count = data.len().min(HEADER - start);
            self.header[start..start + count].copy_from_slice(&data[..count]);
        }
        self.bytes += data.len() as u64;
        self.largest_write = self.largest_write.max(data.len());
        Ok(data.len())
    }

    fn flush(&mut self) -> io::Result<()> {
        Ok(())
    }
}

fn main() {
    let seconds: u64 = std::env::args()
        .nth(1)
        .map_or(3600, |value| value.parse().expect("integer seconds"));
    assert!((1..=3600).contains(&seconds));
    let frames = seconds * u64::from(RATE);
    let options = RenderOptions {
        sample_rate: RATE,
        frames,
        block_frames: BLOCK,
    };
    let patch = workload();
    let mut writer = CountingWriter {
        header: [0; HEADER],
        bytes: 0,
        largest_write: 0,
    };
    let start = Instant::now();
    let prepared = PreparedRender::new(&patch, options).unwrap();
    let prepare_seconds = start.elapsed().as_secs_f64();
    let start = Instant::now();
    let result = prepared.write_wav(&mut writer).unwrap();
    let render_seconds = start.elapsed().as_secs_f64();

    assert_eq!(result.frames, frames);
    assert_eq!(result.channels, 1);
    assert_eq!(result.sample_rate, RATE);
    assert_eq!(writer.bytes, HEADER as u64 + frames * 4);
    assert_eq!(writer.largest_write, BLOCK * 4);
    assert_eq!(&writer.header[..4], b"RIFF");
    assert_eq!(&writer.header[8..16], b"WAVEfmt ");
    assert_eq!(&writer.header[48..52], b"data");
    let data_bytes = u32::from_le_bytes(writer.header[52..56].try_into().unwrap());
    assert_eq!(u64::from(data_bytes), frames * 4);
    let riff_size = u32::from_le_bytes(writer.header[4..8].try_into().unwrap());
    assert_eq!(u64::from(riff_size) + 8, writer.bytes);
    assert_eq!(result.samples_above_full_scale, 0);
    assert!(result.peak > 0.0 && result.peak <= TOTAL_GAIN + 1e-6);
    // Distinct integer-Hz tones are orthogonal over integer seconds.
    let expected_rms = TOTAL_GAIN / (2.0 * VOICES as f64).sqrt();
    assert!((result.rms - expected_rms).abs() < 1e-5);

    println!(
        "{}",
        serde_json::json!({
            "audio_seconds": seconds,
            "sample_rate": RATE,
            "block_frames": BLOCK,
            "voices": VOICES,
            "nodes": patch.nodes.len(),
            "frames": frames,
            "wav_bytes": writer.bytes,
            "largest_write_bytes": writer.largest_write,
            "retained_output_bytes": HEADER,
            "prepare_seconds": prepare_seconds,
            "render_seconds": render_seconds,
            "times_realtime": seconds as f64 / render_seconds,
            "peak": result.peak,
            "rms": result.rms,
            "samples_above_full_scale": result.samples_above_full_scale,
            "writer": "counting_discard"
        })
    );
}
