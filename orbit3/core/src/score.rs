//! Beat-based composition preparation; the sample timeline owns execution.
use crate::timeline::ParameterEvent;
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;

pub const TICKS_PER_BEAT: u64 = 960;

/// Constant integer BPM. Convert absolute ticks directly with integer
/// arithmetic, rounding to the nearest sample (ties up), without accumulating
/// rounded beat lengths. No wall clock, allocation or mutable transport state.
#[derive(Debug, Clone, Copy)]
pub struct Tempo {
    bpm: u32,
    sample_rate: u32,
}

impl Tempo {
    pub fn new(bpm: u32, sample_rate: u32) -> Result<Self, ScoreError> {
        if !(1..=1000).contains(&bpm) || !(8000..=192000).contains(&sample_rate) {
            return Err(ScoreError::InvalidTempo);
        }
        Ok(Self { bpm, sample_rate })
    }

    pub fn frame_at(self, tick: u64) -> Result<u64, ScoreError> {
        let numerator = u128::from(tick) * u128::from(self.sample_rate) * 60;
        let denominator = u128::from(self.bpm) * u128::from(TICKS_PER_BEAT);
        u64::try_from((numerator + denominator / 2) / denominator)
            .map_err(|_| ScoreError::TimeOverflow)
    }
}

/// A note occupies [tick, tick + duration_ticks). MIDI 69 = A4 = 440 Hz.
/// Velocity 1..=127 scales the gain voice; gated instruments use binary gates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Note {
    pub tick: u64,
    pub duration_ticks: u64,
    pub midi: u8,
    pub velocity: u8,
}

/// Explicit binding to existing graph parameters. No new voice allocator.
/// Gain voices use a separately connected gain node; gate voices target the
/// instrument itself. Routing and parameter limits are validated by the graph
/// and prepared timeline, not duplicated in the score compiler.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case", deny_unknown_fields)]
pub enum Voice {
    Gain {
        pitch_node: String,
        gain_node: String,
    },
    Gate {
        instrument: String,
    },
}

impl Voice {
    fn targets(&self) -> (&str, &str, &'static str) {
        match self {
            Self::Gain {
                pitch_node,
                gain_node,
            } => (pitch_node, gain_node, "gain"),
            Self::Gate { instrument } => (instrument, instrument, "gate"),
        }
    }

    fn level(&self, velocity: u8) -> f64 {
        match self {
            Self::Gain { .. } => f64::from(velocity) / 127.0,
            Self::Gate { .. } => 1.0,
        }
    }
}

/// One monophonic lane per voice. Chords use separate tracks and graph voices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Track {
    pub voice: Voice,
    pub notes: Vec<Note>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Score {
    pub bpm: u32,
    pub tracks: Vec<Track>,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "code", rename_all = "snake_case")]
pub enum ScoreError {
    InvalidTempo,
    TimeOverflow,
    EmptyRender,
    EmptyTrack { track: usize },
    DuplicateTarget { track: usize },
    InvalidNote { track: usize, note: usize },
    OverlappingNotes { track: usize, note: usize },
    GateNeedsRest { track: usize, note: usize },
    OutsideRender { track: usize, note: usize },
}

impl std::fmt::Display for ScoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "invalid score: {self:?}")
    }
}

impl std::error::Error for ScoreError {}

impl Score {
    /// Compile a finite score before audio ownership. Input tracks must be
    /// nonempty, ordered, nonoverlapping and own distinct parameter targets.
    /// Each voice starts silent; a note-off at the exclusive render end need
    /// not be emitted. Adjacent gain notes are allowed, while gate instruments
    /// require at least one rendered low sample to retrigger. Stable sorting
    /// preserves note-off before subsequent note-on at the same sample.
    /// Allocates proportional to the score; never called in an audio callback.
    /// Timeline preparation performs graph target, range and Nyquist checks.
    pub fn compile(
        &self,
        sample_rate: u32,
        frames: u64,
    ) -> Result<Vec<ParameterEvent>, ScoreError> {
        let tempo = Tempo::new(self.bpm, sample_rate)?;
        if frames == 0 {
            return Err(ScoreError::EmptyRender);
        }
        let mut targets = BTreeSet::new();
        let mut events = Vec::new();
        for (track_index, track) in self.tracks.iter().enumerate() {
            if track.notes.is_empty() {
                return Err(ScoreError::EmptyTrack { track: track_index });
            }
            let (pitch, level, parameter) = track.voice.targets();
            if !targets.insert((pitch, "frequency")) || !targets.insert((level, parameter)) {
                return Err(ScoreError::DuplicateTarget { track: track_index });
            }
            let mut emit = |frame, node: &str, parameter: &str, value| {
                events.push(ParameterEvent {
                    frame,
                    node: node.into(),
                    parameter: parameter.into(),
                    value,
                });
            };
            emit(0, level, parameter, 0.0);
            let mut previous_end = None;
            for (note_index, note) in track.notes.iter().enumerate() {
                let invalid = || ScoreError::InvalidNote {
                    track: track_index,
                    note: note_index,
                };
                if note.duration_ticks == 0
                    || note.midi > 127
                    || !(1..=127).contains(&note.velocity)
                {
                    return Err(invalid());
                }
                let end_tick = note
                    .tick
                    .checked_add(note.duration_ticks)
                    .ok_or(ScoreError::TimeOverflow)?;
                let start = tempo.frame_at(note.tick)?;
                let end = tempo.frame_at(end_tick)?;
                if start >= end {
                    return Err(invalid());
                }
                if end > frames {
                    return Err(ScoreError::OutsideRender {
                        track: track_index,
                        note: note_index,
                    });
                }
                if let Some((prior_tick, prior_frame)) = previous_end {
                    if note.tick < prior_tick {
                        return Err(ScoreError::OverlappingNotes {
                            track: track_index,
                            note: note_index,
                        });
                    }
                    if matches!(&track.voice, Voice::Gate { .. }) && start <= prior_frame {
                        return Err(ScoreError::GateNeedsRest {
                            track: track_index,
                            note: note_index,
                        });
                    }
                }
                let frequency = 440.0 * 2.0_f64.powf((f64::from(note.midi) - 69.0) / 12.0);
                emit(start, pitch, "frequency", frequency);
                emit(start, level, parameter, track.voice.level(note.velocity));
                if end < frames {
                    emit(end, level, parameter, 0.0);
                }
                previous_end = Some((end_tick, end));
            }
        }
        events.sort_by_key(|event| event.frame);
        Ok(events)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::Patch;
    use crate::offline::{PreparedRender, RenderOptions};

    fn note(tick: u64, duration_ticks: u64, midi: u8) -> Note {
        Note {
            tick,
            duration_ticks,
            midi,
            velocity: 127,
        }
    }

    fn score() -> Score {
        Score {
            bpm: 120,
            tracks: vec![Track {
                voice: Voice::Gain {
                    pitch_node: "osc".into(),
                    gain_node: "gain".into(),
                },
                notes: vec![note(480, 480, 69), note(960, 960, 81)],
            }],
        }
    }

    #[test]
    fn absolute_ticks_do_not_accumulate_rounded_beat_error() {
        let tempo = Tempo::new(137, 44100).unwrap();
        assert_eq!(tempo.frame_at(960 * 137).unwrap(), 60 * 44100);
        assert_eq!(Tempo::new(120, 48000).unwrap().frame_at(480), Ok(12000));
        assert_eq!(Tempo::new(0, 48000).unwrap_err(), ScoreError::InvalidTempo);
        assert_eq!(
            Tempo::new(1, 192000).unwrap().frame_at(u64::MAX),
            Err(ScoreError::TimeOverflow)
        );
    }

    #[test]
    fn gain_notes_compile_in_order_and_render_identically_across_block_sizes() {
        let score = score();
        let events = score.compile(48000, 48000).unwrap();
        assert_eq!(events.len(), 6);
        assert_eq!((events[0].frame, events[0].value), (0, 0.0));
        assert_eq!((events[1].frame, events[1].value), (12000, 440.0));
        assert_eq!((events[3].frame, events[3].value), (24000, 0.0));
        assert_eq!((events[4].frame, events[4].value), (24000, 880.0));
        assert_eq!((events[5].frame, events[5].value), (24000, 1.0));
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator"},
                    {"id":"gain","kind":"gain"},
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
        .unwrap();
        let mut options = RenderOptions {
            sample_rate: 48000,
            frames: 48000,
            block_frames: 128,
        };
        let mut a = Vec::new();
        let report = PreparedRender::with_events(&patch, options, &events)
            .unwrap()
            .write_wav(&mut a)
            .unwrap();
        options.block_frames = 257;
        let mut b = Vec::new();
        PreparedRender::with_events(&patch, options, &events)
            .unwrap()
            .write_wav(&mut b)
            .unwrap();
        assert_eq!(a, b);
        assert!(a[56..56 + 12000 * 4]
            .as_chunks::<4>()
            .0
            .iter()
            .all(|bytes| f32::from_le_bytes(*bytes) == 0.0));
        assert!(report.rms > 0.5);
    }

    #[test]
    fn invalid_notes_overlap_duplicate_targets_and_gate_retrigger_are_rejected() {
        let mut score = score();
        assert!(matches!(
            score.compile(48000, 47999),
            Err(ScoreError::OutsideRender { .. })
        ));
        score.tracks[0].notes[1].tick = 959;
        assert!(matches!(
            score.compile(48000, 48000),
            Err(ScoreError::OverlappingNotes { .. })
        ));
        score.tracks[0].notes[1].tick = 960;
        score.tracks.push(score.tracks[0].clone());
        assert!(matches!(
            score.compile(48000, 48000),
            Err(ScoreError::DuplicateTarget { .. })
        ));
        score.tracks.pop();
        score.tracks[0].voice = Voice::Gate {
            instrument: "bar".into(),
        };
        assert!(matches!(
            score.compile(48000, 48000),
            Err(ScoreError::GateNeedsRest { .. })
        ));
        score.tracks[0].notes[1].tick = 961;
        score.tracks[0].notes[1].duration_ticks = 959;
        assert!(score.compile(48000, 48000).is_ok());
        score.tracks[0].notes[1].velocity = 0;
        assert!(matches!(
            score.compile(48000, 48000),
            Err(ScoreError::InvalidNote { .. })
        ));
    }
}
