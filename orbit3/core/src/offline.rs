//! Offline rendering uses the same prepared engine as native playback.
use crate::dsp::Engine;
use crate::graph::Patch;
use crate::timeline::{ParameterEvent, Timeline};
use serde::Serialize;
use std::io::{self, Write};

/// Explicit sample count avoids rounding ambiguity. Mono IEEE float WAV only.
#[derive(Debug, Clone, Copy)]
pub struct RenderOptions {
    pub sample_rate: u32,
    pub frames: u64,
    pub block_frames: usize,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct RenderReport {
    pub sample_rate: u32,
    pub frames: u64,
    pub channels: u16,
    pub peak: f64,
    pub rms: f64,
    pub samples_above_full_scale: u64,
}

/// Owns a fresh engine and bounded reusable buffers. No device or wall-clock
/// scheduling. Prepare before creating a destination file; consume once to
/// guarantee a fresh sample clock. Not a real-time callback API.
pub struct PreparedRender {
    timeline: Timeline,
    options: RenderOptions,
    data_bytes: u32,
    samples: Vec<f32>,
    bytes: Vec<u8>,
}

impl PreparedRender {
    /// Rejects invalid sizes and unsupported patches before any output is written.
    /// Classic RIFF size limits apply; RF64 and stereo are not supported.
    pub fn new(patch: &Patch, options: RenderOptions) -> io::Result<Self> {
        Self::with_events(patch, options, &[])
    }

    /// Events must fall within the requested render and are validated before
    /// any file creation. The original patch remains unchanged.
    pub fn with_events(
        patch: &Patch,
        options: RenderOptions,
        events: &[ParameterEvent],
    ) -> io::Result<Self> {
        if !(8000..=192000).contains(&options.sample_rate)
            || !(1..=8192).contains(&options.block_frames)
            || options.frames == 0
        {
            return Err(invalid("invalid sample rate, frame count or block size"));
        }
        let data_bytes = options
            .frames
            .checked_mul(4)
            .and_then(|bytes| u32::try_from(bytes).ok())
            .filter(|&bytes| bytes <= u32::MAX - 48)
            .ok_or_else(|| invalid("render exceeds RIFF size limit"))?;
        let engine = Engine::prepare(patch, f64::from(options.sample_rate), options.block_frames)
            .map_err(|error| invalid(format!("DSP preparation: {error:?}")))?;
        if let Some(index) = events
            .iter()
            .position(|event| event.frame >= options.frames)
        {
            return Err(invalid(format!("event {index} lies outside the render")));
        }
        let timeline = Timeline::prepare(engine, events)
            .map_err(|error| invalid(format!("timeline preparation: {error:?}")))?;
        Ok(Self {
            timeline,
            options,
            data_bytes,
            samples: vec![0.0; options.block_frames],
            bytes: vec![0; options.block_frames * 4],
        })
    }

    /// Streams a complete mono 32-bit float WAV to a caller-owned writer.
    /// Preserves samples above unity; rejects non-finite output. Errors may
    /// leave partial output, so the file owner must handle cleanup.
    pub fn write_wav(mut self, mut writer: impl Write) -> io::Result<RenderReport> {
        let options = self.options;
        // RIFF/WAVE, 16-byte fmt (IEEE float), fact sample count, data chunk.
        writer.write_all(b"RIFF")?;
        writer.write_all(&(self.data_bytes + 48).to_le_bytes())?;
        writer.write_all(b"WAVEfmt ")?;
        writer.write_all(&16_u32.to_le_bytes())?;
        writer.write_all(&3_u16.to_le_bytes())?;
        writer.write_all(&1_u16.to_le_bytes())?;
        writer.write_all(&options.sample_rate.to_le_bytes())?;
        writer.write_all(&(options.sample_rate * 4).to_le_bytes())?;
        writer.write_all(&4_u16.to_le_bytes())?;
        writer.write_all(&32_u16.to_le_bytes())?;
        writer.write_all(b"fact")?;
        writer.write_all(&4_u32.to_le_bytes())?;
        writer.write_all(&(options.frames as u32).to_le_bytes())?;
        writer.write_all(b"data")?;
        writer.write_all(&self.data_bytes.to_le_bytes())?;

        let mut remaining = options.frames;
        let mut peak = 0.0_f64;
        let mut energy = 0.0_f64;
        let mut above = 0_u64;
        while remaining > 0 {
            let count = remaining.min(options.block_frames as u64) as usize;
            let block = &mut self.samples[..count];
            self.timeline
                .render(block)
                .map_err(|error| io::Error::other(format!("timeline render: {error:?}")))?;
            for (sample, bytes) in block.iter().zip(self.bytes.as_chunks_mut::<4>().0) {
                if !sample.is_finite() {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "non-finite DSP sample",
                    ));
                }
                let value = f64::from(*sample);
                peak = peak.max(value.abs());
                energy += value * value;
                above += u64::from(value.abs() > 1.0);
                *bytes = sample.to_le_bytes();
            }
            writer.write_all(&self.bytes[..count * 4])?;
            remaining -= count as u64;
        }
        writer.flush()?;
        Ok(RenderReport {
            sample_rate: options.sample_rate,
            frames: options.frames,
            channels: 1,
            peak,
            rms: (energy / options.frames as f64).sqrt(),
            samples_above_full_scale: above,
        })
    }
}

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch() -> Patch {
        serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"gain","kind":"gain","parameters":{"gain":2}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"osc","port":"audio_out"},
                     "to":{"node":"gain","port":"audio_in"}},
                    {"from":{"node":"gain","port":"audio_out"},
                     "to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap()
    }

    #[test]
    fn exact_float_wav_and_statistics_independent_of_block_size() {
        let mut options = RenderOptions {
            sample_rate: 48000,
            frames: 9,
            block_frames: 4,
        };
        let mut first = Vec::new();
        let a = PreparedRender::new(&patch(), options)
            .unwrap()
            .write_wav(&mut first)
            .unwrap();
        options.block_frames = 9;
        let mut second = Vec::new();
        let b = PreparedRender::new(&patch(), options)
            .unwrap()
            .write_wav(&mut second)
            .unwrap();
        assert_eq!(a, b);
        assert_eq!(first, second);
        assert_eq!(&first[..4], b"RIFF");
        assert_eq!(&first[8..16], b"WAVEfmt ");
        assert_eq!(&first[36..40], b"fact");
        assert_eq!(&first[48..52], b"data");
        assert_eq!(u32::from_le_bytes(first[4..8].try_into().unwrap()), 84);
        assert_eq!(first.len(), 56 + 9 * 4);
        assert_eq!(f32::from_le_bytes(first[60..64].try_into().unwrap()), 2.0);
        assert_eq!(a.peak, 2.0);
        assert_eq!(a.samples_above_full_scale, 4);
        assert!((a.rms - (16.0_f64 / 9.0).sqrt()).abs() < 1e-6);
    }

    #[test]
    fn scheduled_render_uses_exact_frames_and_rejects_outside_events() {
        let mut options = RenderOptions {
            sample_rate: 48000,
            frames: 9,
            block_frames: 4,
        };
        let mut event = ParameterEvent {
            frame: 3,
            node: "gain".into(),
            parameter: "gain".into(),
            value: 0.0,
        };
        let mut a = Vec::new();
        PreparedRender::with_events(&patch(), options, std::slice::from_ref(&event))
            .unwrap()
            .write_wav(&mut a)
            .unwrap();
        options.block_frames = 9;
        let mut b = Vec::new();
        PreparedRender::with_events(&patch(), options, std::slice::from_ref(&event))
            .unwrap()
            .write_wav(&mut b)
            .unwrap();
        assert_eq!(a, b);
        assert_eq!(f32::from_le_bytes(a[60..64].try_into().unwrap()), 2.0);
        assert!(a[68..].iter().all(|byte| *byte == 0));
        event.frame = options.frames;
        assert!(PreparedRender::with_events(&patch(), options, &[event]).is_err());
    }

    #[test]
    fn rejects_invalid_and_oversized_requests() {
        let mut options = RenderOptions {
            sample_rate: 48000,
            frames: u64::MAX,
            block_frames: 128,
        };
        assert!(PreparedRender::new(&Patch::default(), options).is_err());
        options.frames = 1;
        options.block_frames = 0;
        assert!(PreparedRender::new(&Patch::default(), options).is_err());
    }
}
