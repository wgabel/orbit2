//! Deterministic sample-clock parameter events, independent of IO or UI.
use crate::dsp::{Engine, ParameterError, ParameterTarget};
use serde::{Deserialize, Serialize};

/// Absolute frame index at the engine's sample rate. Events are applied
/// before that sample is rendered. Equal-frame events run in input order.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ParameterEvent {
    pub frame: u64,
    pub node: String,
    pub parameter: String,
    pub value: f64,
}

#[derive(Debug, PartialEq, Eq)]
pub enum TimelineError {
    OutOfOrder { event: usize },
    UnknownTarget { event: usize },
    InvalidValue { event: usize, error: ParameterError },
    BlockTooLarge,
    ClockOverflow,
}

#[derive(Clone, Copy)]
struct PreparedEvent {
    frame: u64,
    target: ParameterTarget,
    value: f64,
}

/// Owns the prepared engine and immutable resolved schedule. Prepare on the
/// application thread, then transfer to the exclusive audio owner. The
/// renderer has no allocations, deallocations, string lookups, locks or IO.
/// Work per call is bounded by the block length and events in that block;
/// dense schedules must be benchmarked before real-time adoption. Drop off
/// the audio thread. No implicit looping, seeking or wall-clock scheduling.
pub struct Timeline {
    engine: Engine,
    events: Vec<PreparedEvent>,
    next: usize,
    frame: u64,
}

impl Timeline {
    /// Resolve and validate every event without mutating DSP state. The engine
    /// is consumed, so resolved targets cannot outlive or escape its plan.
    /// Input must be nondecreasing by frame; no silent sorting or skipping.
    pub fn prepare(engine: Engine, events: &[ParameterEvent]) -> Result<Self, TimelineError> {
        let mut prepared = Vec::with_capacity(events.len());
        let mut previous = 0;
        for (index, event) in events.iter().enumerate() {
            if event.frame < previous {
                return Err(TimelineError::OutOfOrder { event: index });
            }
            previous = event.frame;
            let target = engine
                .parameter_target(&event.node, &event.parameter)
                .ok_or(TimelineError::UnknownTarget { event: index })?;
            engine
                .checked_parameter_spec(target, event.value)
                .map_err(|error| TimelineError::InvalidValue {
                    event: index,
                    error,
                })?;
            prepared.push(PreparedEvent {
                frame: event.frame,
                target,
                value: event.value,
            });
        }
        Ok(Self {
            engine,
            events: prepared,
            next: 0,
            frame: 0,
        })
    }

    pub(crate) fn max_block_frames(&self) -> usize {
        self.engine.max_block_frames()
    }

    pub(crate) fn last_event_frame(&self) -> Option<u64> {
        self.events.last().map(|event| event.frame)
    }

    /// Absolute frame of the next sample. Empty renders do not advance it.
    pub fn frame(&self) -> u64 {
        self.frame
    }

    /// Split the caller's block only at event boundaries. No graph
    /// recompilation or DSP state reset. An oversized block or clock
    /// overflow leaves output, engine, cursor and clock unchanged.
    pub fn render(&mut self, output: &mut [f32]) -> Result<(), TimelineError> {
        if output.len() > self.engine.max_block_frames() {
            return Err(TimelineError::BlockTooLarge);
        }
        let end = self
            .frame
            .checked_add(output.len() as u64)
            .ok_or(TimelineError::ClockOverflow)?;
        let mut offset = 0;
        while self.frame < end {
            while let Some(event) = self.events.get(self.next) {
                if event.frame != self.frame {
                    break;
                }
                self.engine
                    .set_parameter(event.target, event.value)
                    .expect("validated event belongs to this engine");
                self.next += 1;
            }
            let boundary = self
                .events
                .get(self.next)
                .map_or(end, |event| end.min(event.frame));
            let count = (boundary - self.frame) as usize;
            self.engine
                .render(&mut output[offset..offset + count])
                .expect("segment fits prepared block");
            self.frame = boundary;
            offset += count;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::graph::Patch;

    fn patch() -> Patch {
        serde_json::from_str(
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
        .unwrap()
    }

    fn gain(frame: u64, value: f64) -> ParameterEvent {
        ParameterEvent {
            frame,
            node: "gain".into(),
            parameter: "gain".into(),
            value,
        }
    }

    #[test]
    fn exact_event_boundaries_and_same_frame_order_across_block_sizes() {
        let events = [gain(0, 0.25), gain(3, 0.5), gain(3, 0.75), gain(7, 0.0)];
        let mut a =
            Timeline::prepare(Engine::prepare(&patch(), 48000.0, 12).unwrap(), &events).unwrap();
        let mut b =
            Timeline::prepare(Engine::prepare(&patch(), 48000.0, 4).unwrap(), &events).unwrap();
        let mut whole = [0.0; 12];
        let mut split = [0.0; 12];
        a.render(&mut whole).unwrap();
        b.render(&mut split[..3]).unwrap();
        b.render(&mut []).unwrap();
        b.render(&mut split[3..7]).unwrap();
        b.render(&mut split[7..11]).unwrap();
        b.render(&mut split[11..]).unwrap();
        assert_eq!(whole, split);
        assert_eq!(a.frame(), 12);
        assert_eq!(b.frame(), 12);
        assert_eq!(whole[1], 0.25);
        assert_eq!(whole[3], -0.75);
        assert_eq!(whole[5], 0.75);
        assert_eq!(whole[7..], [0.0; 5]);
    }

    #[test]
    fn invalid_events_and_oversized_blocks_are_rejected() {
        let engine = || Engine::prepare(&patch(), 48000.0, 4).unwrap();
        assert!(matches!(
            Timeline::prepare(engine(), &[gain(2, 1.0), gain(1, 1.0)]),
            Err(TimelineError::OutOfOrder { event: 1 })
        ));
        assert!(matches!(
            Timeline::prepare(engine(), &[gain(0, 5.0)]),
            Err(TimelineError::InvalidValue {
                event: 0,
                error: ParameterError::OutOfRange
            })
        ));
        let mut unknown = gain(0, 1.0);
        unknown.node = "missing".into();
        assert!(matches!(
            Timeline::prepare(engine(), &[unknown]),
            Err(TimelineError::UnknownTarget { event: 0 })
        ));
        let mut timeline = Timeline::prepare(engine(), &[gain(0, 1.0)]).unwrap();
        let mut oversized = [42.0; 5];
        assert_eq!(
            timeline.render(&mut oversized),
            Err(TimelineError::BlockTooLarge)
        );
        assert_eq!(oversized, [42.0; 5]);
        assert_eq!(timeline.frame(), 0);
        assert_eq!(timeline.next, 0);
        timeline.frame = u64::MAX;
        assert_eq!(
            timeline.render(&mut oversized[..1]),
            Err(TimelineError::ClockOverflow)
        );
    }
}
