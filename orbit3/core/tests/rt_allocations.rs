//! Dedicated integration test: count heap operations on the rendering thread only.
use orbit_core::dsp::Engine;
use orbit_core::graph::Patch;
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
    let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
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
