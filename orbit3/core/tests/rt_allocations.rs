//! Dedicated integration test: count heap operations on the rendering thread only.
use orbit_core::dsp::{BufferMode, Engine, ExecutionMode, SineAlgorithm};
use orbit_core::graph::Patch;
use orbit_core::playback::{channel, PlaybackAck, PlaybackCommand};
use orbit_core::timeline::{ParameterEvent, Timeline};
use orbit_core::transport::Transport;
use std::alloc::{GlobalAlloc, Layout, System};
use std::cell::Cell;

thread_local! {
    static COUNT: Cell<Option<usize>> = const { Cell::new(None) };
}

fn record() {
    // No heap-backed state or synchronization in the allocator instrumentation.
    let _ = COUNT.try_with(|count| {
        if let Some(value) = count.get() {
            count.set(Some(value + 1));
        }
    });
}

struct CountingAllocator;

// SAFETY: all allocation operations preserve System's pointer/layout contracts;
// instrumentation only increments a thread-local counter.
unsafe impl GlobalAlloc for CountingAllocator {
    unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
        record();
        unsafe { System.alloc(layout) }
    }

    unsafe fn alloc_zeroed(&self, layout: Layout) -> *mut u8 {
        record();
        unsafe { System.alloc_zeroed(layout) }
    }

    unsafe fn realloc(&self, ptr: *mut u8, layout: Layout, size: usize) -> *mut u8 {
        record();
        unsafe { System.realloc(ptr, layout, size) }
    }

    unsafe fn dealloc(&self, ptr: *mut u8, layout: Layout) {
        record();
        unsafe { System.dealloc(ptr, layout) }
    }
}

#[global_allocator]
static ALLOCATOR: CountingAllocator = CountingAllocator;

#[test]
fn render_and_parameter_changes_do_not_touch_heap() {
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
    for (algorithm, mode) in [
        (SineAlgorithm::Direct, ExecutionMode::Separate),
        (SineAlgorithm::InterpolatedTable, ExecutionMode::Separate),
        (SineAlgorithm::FixedPointTable, ExecutionMode::Separate),
        (SineAlgorithm::Direct, ExecutionMode::FusedChains),
        (SineAlgorithm::InterpolatedTable, ExecutionMode::FusedChains),
        (SineAlgorithm::FixedPointTable, ExecutionMode::FusedChains),
    ] {
        let mut engine =
            Engine::prepare_with_storage(&patch, 48000.0, 128, algorithm, mode, BufferMode::Reuse)
                .unwrap();
        let frequency = engine.parameter_target("osc", "frequency").unwrap();
        let gain = engine.parameter_target("gain", "gain").unwrap();
        let mut output = [0.0; 128];

        COUNT.with(|count| count.set(Some(0)));
        for i in 0..1000 {
            engine
                .set_parameter(frequency, 220.0 + f64::from(i))
                .unwrap();
            engine.set_parameter(gain, 0.5).unwrap();
            engine.render(&mut output).unwrap();
            std::hint::black_box(&output);
        }
        let operations = COUNT.with(|count| count.replace(None)).unwrap();
        assert_eq!(operations, 0);
    }
}

#[cfg(feature = "faust-instruments")]
#[test]
fn physical_marimba_rings_without_heap_operations() {
    let patch: Patch = serde_json::from_str(
        r#"{
            "schema_version":1,
            "nodes":[
                {"id":"bar","kind":"marimba"},
                {"id":"out","kind":"output"}
            ],
            "connections":[
                {"from":{"node":"bar","port":"audio_out"},
                 "to":{"node":"out","port":"audio_in"}}
            ]
        }"#,
    )
    .unwrap();
    let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
    let gate = engine.parameter_target("bar", "gate").unwrap();
    let frequency = engine.parameter_target("bar", "frequency").unwrap();
    let mut output = [0.0; 128];
    engine.render(&mut output).unwrap();
    assert!(output.iter().all(|&sample| sample == 0.0));

    COUNT.with(|count| count.set(Some(0)));
    engine.set_parameter(frequency, 330.0).unwrap();
    engine.set_parameter(gate, 1.0).unwrap();
    let mut early = 0.0_f64;
    let mut late = 0.0_f64;
    let mut finite = true;
    for block in 0..400 {
        engine.render(&mut output).unwrap();
        for sample in output {
            finite &= sample.is_finite();
            let energy = f64::from(sample).powi(2);
            if block < 40 {
                early += energy;
            }
            if block >= 360 {
                late += energy;
            }
        }
    }
    engine.set_parameter(gate, 0.0).unwrap();
    engine.set_parameter(gate, 1.0).unwrap();
    engine.render(&mut output).unwrap();
    let operations = COUNT.with(|count| count.replace(None)).unwrap();
    assert_eq!(operations, 0);
    assert!(finite);
    assert!(early > 1e-12, "strike must produce audible-band energy");
    assert!(late < early * 0.01, "held gate must not sustain excitation");
    assert!(output.iter().any(|sample| sample.abs() > 1e-8));
}

#[test]
fn scheduled_parameter_events_do_not_touch_heap_during_render() {
    let patch: Patch = serde_json::from_str(
        r#"{
            "schema_version":1,
            "nodes":[
                {"id":"mod","kind":"oscillator","parameters":{"frequency":220}},
                {"id":"lfo","kind":"lfo","parameters":{"frequency":5}},
                {"id":"value","kind":"control_value"},
                {"id":"osc","kind":"oscillator"},
                {"id":"gain","kind":"gain"},
                {"id":"effect","kind":"pulse"},
                {"id":"out","kind":"output"}
            ],
            "connections":[
                {"from":{"node":"mod","port":"audio_out"},
                 "to":{"node":"osc","port":"frequency_in"}},
                {"from":{"node":"osc","port":"audio_out"},
                 "to":{"node":"gain","port":"audio_in"}},
                {"from":{"node":"mod","port":"audio_out"},
                 "to":{"node":"gain","port":"gain_in"}},
                {"from":{"node":"lfo","port":"control_out"},
                 "to":{"node":"gain","port":"gain_in"}},
                {"from":{"node":"mod","port":"audio_out"},
                 "to":{"node":"value","port":"value_in"}},
                {"from":{"node":"value","port":"control_out"},
                 "to":{"node":"lfo","port":"frequency_in"}},
                {"from":{"node":"value","port":"control_out"},
                 "to":{"node":"gain","port":"depth_scale_in"}},
                {"from":{"node":"gain","port":"audio_out"},
                 "to":{"node":"effect","port":"audio_in"}},
                {"from":{"node":"lfo","port":"control_out"},
                 "to":{"node":"effect","port":"intensity_in"},"amount":0.2},
                {"from":{"node":"effect","port":"audio_out"},
                 "to":{"node":"out","port":"audio_in"}}
            ]
        }"#,
    )
    .unwrap();
    let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
    let edge = patch
        .connections
        .iter()
        .find(|edge| edge.to.port == "intensity_in")
        .unwrap();
    let amount = engine.modulation_target(&edge.from, &edge.to).unwrap();
    let intensity = engine.parameter_target("effect", "intensity").unwrap();
    let mut output = [0.0; 128];
    COUNT.with(|count| count.set(Some(0)));
    for i in 0..100 {
        engine
            .set_modulation_amount(amount, f64::from(i) / 100.0)
            .unwrap();
        engine
            .set_parameter(intensity, f64::from(i) / 100.0)
            .unwrap();
        engine.render(&mut output).unwrap();
        std::hint::black_box(&output);
    }
    let operations = COUNT.with(|count| count.replace(None)).unwrap();
    assert_eq!(operations, 0);
    let events: Vec<_> = (0..1000)
        .map(|i| ParameterEvent {
            frame: i * 13,
            node: "effect".into(),
            parameter: "intensity".into(),
            value: (i % 101) as f64 / 100.0,
        })
        .collect();
    let timeline =
        Timeline::prepare(Engine::prepare(&patch, 48000.0, 128).unwrap(), &events).unwrap();
    let transport = Transport::new(timeline, 14080).unwrap();
    let (mut control, mut audio) = channel(transport);
    let mut output = [0.0; 128];
    COUNT.with(|count| count.set(Some(0)));
    for _ in 0..110 {
        control.submit(PlaybackCommand::Pause).unwrap();
        assert_eq!(audio.render(&mut output).unwrap(), 0);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        control.submit(PlaybackCommand::Play).unwrap();
        assert_eq!(audio.render(&mut output).unwrap(), 128);
        assert_eq!(control.poll_ack(), Some(PlaybackAck::Applied));
        std::hint::black_box(&output);
    }
    let operations = COUNT.with(|count| count.replace(None)).unwrap();
    assert_eq!(operations, 0);
    assert_eq!(audio.status().frame, 14080);
}
