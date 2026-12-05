//! Audio-owner playback state over the existing prepared sample timeline.
use crate::timeline::{Timeline, TimelineError};
use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PlaybackState {
    Ready,
    Playing,
    Paused,
    Stopped,
    Finished,
}

/// Copyable snapshot; position is the next musical sample, not the device's
/// queued or audible position. Paused and terminal states retain it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct PlaybackStatus {
    pub state: PlaybackState,
    pub frame: u64,
    pub duration_frames: u64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum TransportError {
    InvalidDuration,
    NonzeroStart,
    EventOutsideDuration,
    RestartRequired,
    BlockTooLarge,
    Timeline(TimelineError),
}

impl std::fmt::Display for TransportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "transport: {self:?}")
    }
}

impl std::error::Error for TransportError {}

/// Finite playback of one prepared timeline. The exclusive audio owner
/// serializes controls and render calls at block boundaries. No allocations,
/// locks, IO or plan rebuild on render or control operations. Prepare and
/// retire the entire transport off the callback. Stop/finish are terminal:
/// restarting uses a fresh prepared timeline to reset all instrument state.
pub struct Transport {
    timeline: Timeline,
    duration_frames: u64,
    state: PlaybackState,
}

impl Transport {
    /// Consumes a fresh timeline; reject zero duration and events beyond the
    /// last playable sample rather than silently discarding them.
    pub fn new(timeline: Timeline, duration_frames: u64) -> Result<Self, TransportError> {
        if duration_frames == 0 {
            return Err(TransportError::InvalidDuration);
        }
        if timeline.frame() != 0 {
            return Err(TransportError::NonzeroStart);
        }
        if timeline
            .last_event_frame()
            .is_some_and(|frame| frame >= duration_frames)
        {
            return Err(TransportError::EventOutsideDuration);
        }
        Ok(Self {
            timeline,
            duration_frames,
            state: PlaybackState::Ready,
        })
    }

    pub(crate) fn max_block_frames(&self) -> usize {
        self.timeline.max_block_frames()
    }

    pub fn status(&self) -> PlaybackStatus {
        PlaybackStatus {
            state: self.state,
            frame: self.timeline.frame(),
            duration_frames: self.duration_frames,
        }
    }

    /// Start or resume without resetting DSP state. Repeated play is harmless.
    /// A stopped or finished timeline requires fresh off-thread preparation.
    pub fn play(&mut self) -> Result<(), TransportError> {
        match self.state {
            PlaybackState::Ready | PlaybackState::Paused | PlaybackState::Playing => {
                self.state = PlaybackState::Playing;
                Ok(())
            }
            PlaybackState::Stopped | PlaybackState::Finished => {
                Err(TransportError::RestartRequired)
            }
        }
    }

    /// Freeze the musical clock and DSP state; other states are unchanged.
    pub fn pause(&mut self) {
        if self.state == PlaybackState::Playing {
            self.state = PlaybackState::Paused;
        }
    }

    /// Terminal silence; retain last position for diagnostics. Idempotent.
    /// Restart by replacing the transport outside the audio callback.
    pub fn stop(&mut self) {
        self.state = PlaybackState::Stopped;
    }

    /// Overwrite a device block. Return the number of musical samples
    /// advanced, which can be smaller than the block or zero. Silence fills
    /// the remainder, including while paused. Oversized blocks leave output
    /// and state unchanged. No fade or loop semantics in this prototype.
    pub fn render(&mut self, output: &mut [f32]) -> Result<usize, TransportError> {
        if output.len() > self.timeline.max_block_frames() {
            return Err(TransportError::BlockTooLarge);
        }
        if self.state != PlaybackState::Playing {
            output.fill(0.0);
            return Ok(0);
        }
        let remaining = self.duration_frames - self.timeline.frame();
        let count = remaining.min(output.len() as u64) as usize;
        self.timeline
            .render(&mut output[..count])
            .map_err(TransportError::Timeline)?;
        output[count..].fill(0.0);
        if self.timeline.frame() == self.duration_frames {
            self.state = PlaybackState::Finished;
        }
        Ok(count)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsp::Engine;
    use crate::graph::Patch;
    use crate::timeline::ParameterEvent;

    fn timeline() -> Timeline {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"gain","kind":"gain","parameters":{"gain":0.5}},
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
        let events = [ParameterEvent {
            frame: 3,
            node: "gain".into(),
            parameter: "gain".into(),
            value: 0.25,
        }];
        Timeline::prepare(Engine::prepare(&patch, 48000.0, 8).unwrap(), &events).unwrap()
    }

    #[test]
    fn pause_resume_and_finish_preserve_the_exact_sample_sequence() {
        let mut reference = timeline();
        let mut expected = [0.0; 7];
        reference.render(&mut expected).unwrap();
        let mut transport = Transport::new(timeline(), 7).unwrap();
        let mut output = [42.0; 8];
        assert_eq!(transport.render(&mut output), Ok(0));
        assert_eq!(output, [0.0; 8]);
        transport.play().unwrap();
        assert_eq!(transport.render(&mut output[..3]), Ok(3));
        assert_eq!(output[..3], expected[..3]);
        transport.pause();
        output.fill(42.0);
        assert_eq!(transport.render(&mut output), Ok(0));
        assert_eq!(transport.status().frame, 3);
        assert_eq!(output, [0.0; 8]);
        transport.play().unwrap();
        assert_eq!(transport.render(&mut output), Ok(4));
        assert_eq!(output[..4], expected[3..]);
        assert_eq!(output[4..], [0.0; 4]);
        assert_eq!(transport.status().state, PlaybackState::Finished);
        assert_eq!(transport.status().frame, 7);
        assert_eq!(transport.play(), Err(TransportError::RestartRequired));
        assert_eq!(transport.render(&mut output), Ok(0));
        assert_eq!(output, [0.0; 8]);
    }

    #[test]
    fn invalid_requests_and_stop_do_not_advance_the_clock() {
        assert!(matches!(
            Transport::new(timeline(), 3),
            Err(TransportError::EventOutsideDuration)
        ));
        assert!(matches!(
            Transport::new(timeline(), 0),
            Err(TransportError::InvalidDuration)
        ));
        let mut transport = Transport::new(timeline(), 7).unwrap();
        transport.play().unwrap();
        let mut oversized = [42.0; 9];
        assert_eq!(
            transport.render(&mut oversized),
            Err(TransportError::BlockTooLarge)
        );
        assert_eq!(oversized, [42.0; 9]);
        assert_eq!(transport.status().frame, 0);
        transport.render(&mut oversized[..2]).unwrap();
        transport.stop();
        assert_eq!(transport.status().state, PlaybackState::Stopped);
        assert_eq!(transport.status().frame, 2);
        assert_eq!(transport.play(), Err(TransportError::RestartRequired));
        assert_eq!(transport.render(&mut oversized[..8]), Ok(0));
        let restarted = Transport::new(timeline(), 7).unwrap();
        assert_eq!(restarted.status().frame, 0);
        assert_eq!(restarted.status().state, PlaybackState::Ready);
    }
}
