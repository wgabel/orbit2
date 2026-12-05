//! C ABI adapter: C++ owns the handle, Rust owns DSP state and scratch storage.
use orbit_core::dsp::{Engine, ExecutionMode, SineAlgorithm};
use orbit_core::graph::{NodeKind, Patch};
use orbit_core::playback::{
    channel, PlaybackAck, PlaybackCommand, PlaybackController, PlaybackRenderer,
};
use orbit_core::score::Score;
use orbit_core::timeline::Timeline;
use orbit_core::transport::Transport;
use orbit_stress_common::workload;

const CHUNK: usize = 128;

enum Source {
    Stress(Engine),
    Scheduled(PlaybackRenderer),
}

pub struct Renderer {
    source: Source,
    fused_chains: u32,
    scratch: [f32; CHUNK],
}

/// Allocate on the control thread. Null means invalid arguments or preparation failure.
#[no_mangle]
pub extern "C" fn orbit_create(
    voices: u32,
    rate: u32,
    mode: u32,
    algorithm: u32,
    execution: u32,
) -> *mut Renderer {
    if !(1..=512).contains(&voices) || rate == 0 || mode > 2 || (mode == 2 && voices != 1) {
        return std::ptr::null_mut();
    }
    // Mode 0 preserves the original cross-platform workload. Modes 1 and 2
    // use the proven audible 880 Hz tone at 0.15 combined peak. Every
    // oscillator remains an independent prepared kernel in stress mode.
    // Mode 2 restricts the workload to one reference oscillator.
    let mut patch = workload(voices);
    for node in &mut patch.nodes {
        match (mode, node.kind) {
            (1 | 2, NodeKind::Gain) => {
                node.parameters
                    .insert("gain".into(), 0.15 / f64::from(voices));
            }
            (1 | 2, NodeKind::Oscillator) => {
                node.parameters.insert("frequency".into(), 880.0);
            }
            _ => {}
        }
    }
    let algorithm = match algorithm {
        0 => SineAlgorithm::Direct,
        1 => SineAlgorithm::InterpolatedTable,
        2 => SineAlgorithm::FixedPointTable,
        _ => return std::ptr::null_mut(),
    };
    let execution = match execution {
        0 => ExecutionMode::Separate,
        1 => ExecutionMode::FusedChains,
        _ => return std::ptr::null_mut(),
    };
    let Ok(engine) =
        Engine::prepare_with_options(&patch, f64::from(rate), CHUNK, algorithm, execution)
    else {
        return std::ptr::null_mut();
    };
    let fused_chains = engine.fused_chain_count() as u32;
    Box::into_raw(Box::new(Renderer {
        source: Source::Stress(engine),
        fused_chains,
        scratch: [0.0; CHUNK],
    }))
}

/// Prepare a finite score on the management thread. Returns null on invalid
/// JSON, score, DSP preparation or duration. On success, returns two distinct
/// owned handles; the controller never aliases mutable audio state.
///
/// # Safety
/// Both input buffers must be readable for their supplied byte lengths.
/// controller_out must be writable and not overlap the input buffers.
/// On success destroy each handle exactly once, after stream closure.
#[no_mangle]
pub unsafe extern "C" fn orbit_create_score(
    patch: *const u8,
    patch_len: usize,
    score: *const u8,
    score_len: usize,
    rate: u32,
    duration_frames: u64,
    controller_out: *mut *mut PlaybackController,
) -> *mut Renderer {
    if controller_out.is_null() {
        return std::ptr::null_mut();
    }
    unsafe { *controller_out = std::ptr::null_mut() };
    if patch.is_null()
        || score.is_null()
        || patch_len > 1024 * 1024
        || score_len > 1024 * 1024
        || duration_frames == 0
    {
        return std::ptr::null_mut();
    }
    let patch = unsafe { std::slice::from_raw_parts(patch, patch_len) };
    let score = unsafe { std::slice::from_raw_parts(score, score_len) };
    let Ok(patch) = serde_json::from_slice::<Patch>(patch) else {
        return std::ptr::null_mut();
    };
    let Ok(score) = serde_json::from_slice::<Score>(score) else {
        return std::ptr::null_mut();
    };
    let Ok(events) = score.compile(rate, duration_frames) else {
        return std::ptr::null_mut();
    };
    let Ok(engine) = Engine::prepare(&patch, f64::from(rate), CHUNK) else {
        return std::ptr::null_mut();
    };
    let fused_chains = engine.fused_chain_count() as u32;
    let Ok(timeline) = Timeline::prepare(engine, &events) else {
        return std::ptr::null_mut();
    };
    let Ok(transport) = Transport::new(timeline, duration_frames) else {
        return std::ptr::null_mut();
    };
    let (control, renderer) = channel(transport);
    unsafe { *controller_out = Box::into_raw(Box::new(control)) };
    Box::into_raw(Box::new(Renderer {
        source: Source::Scheduled(renderer),
        fused_chains,
        scratch: [0.0; CHUNK],
    }))
}

/// Submit Play=1, Pause=2, Stop=3. False means invalid or busy.
/// # Safety
/// Only the management owner may access its live controller handle.
#[no_mangle]
pub unsafe extern "C" fn orbit_submit(control: *mut PlaybackController, command: u32) -> bool {
    let Some(control) = (unsafe { control.as_mut() }) else {
        return false;
    };
    let command = match command {
        1 => PlaybackCommand::Play,
        2 => PlaybackCommand::Pause,
        3 => PlaybackCommand::Stop,
        _ => return false,
    };
    control.submit(command).is_ok()
}

/// Poll once: 0=pending/idle, 1=applied, 2=restart required, -1=invalid handle.
/// # Safety
/// Only the management owner may access its live controller handle.
#[no_mangle]
pub unsafe extern "C" fn orbit_poll_ack(control: *mut PlaybackController) -> i32 {
    let Some(control) = (unsafe { control.as_mut() }) else {
        return -1;
    };
    match control.poll_ack() {
        None => 0,
        Some(PlaybackAck::Applied) => 1,
        Some(PlaybackAck::RestartRequired) => 2,
    }
}

/// # Safety
/// Release a live controller exactly once, after stream closure.
#[no_mangle]
pub unsafe extern "C" fn orbit_destroy_controller(control: *mut PlaybackController) {
    if !control.is_null() {
        drop(unsafe { Box::from_raw(control) });
    }
}

/// Read-only preparation diagnostic before starting playback.
///
/// # Safety
/// Handle must be live and exclusively accessible to the management thread.
#[no_mangle]
pub unsafe extern "C" fn orbit_fused_chain_count(handle: *const Renderer) -> u32 {
    if handle.is_null() {
        return 0;
    }
    unsafe { (*handle).fused_chains }
}

/// Render into caller-owned mono storage without allocating. Return musical
/// frames advanced (including zero while paused), or -1 on invalid input.
///
/// # Safety
/// Handle must be live and exclusively owned by this callback. Output must be
/// writable for frames floats, non-overlapping with the handle, and non-null.
#[no_mangle]
pub unsafe extern "C" fn orbit_render(
    handle: *mut Renderer,
    output: *mut f32,
    frames: u32,
) -> i32 {
    if handle.is_null() || output.is_null() || frames > 65536 {
        return -1;
    }
    // SAFETY: the C++ owner guarantees these conditions until stream closure.
    let renderer = unsafe { &mut *handle };
    let output = unsafe { std::slice::from_raw_parts_mut(output, frames as usize) };
    let mut advanced = 0;
    for chunk in output.chunks_mut(CHUNK) {
        let scratch = &mut renderer.scratch[..chunk.len()];
        let count = match &mut renderer.source {
            Source::Stress(engine) => engine.render(scratch).ok().map(|()| scratch.len()),
            Source::Scheduled(audio) => audio.render(scratch).ok(),
        };
        let Some(count) = count else {
            output.fill(0.0);
            return -1;
        };
        advanced += count;
        chunk.copy_from_slice(scratch);
    }
    advanced as i32
}

/// Release on the management thread only after callbacks have stopped.
///
/// # Safety
/// Handle must have been returned by orbit_create and not previously freed.
#[no_mangle]
pub unsafe extern "C" fn orbit_destroy(handle: *mut Renderer) {
    if !handle.is_null() {
        // SAFETY: the caller transfers sole ownership back after stopping playback.
        drop(unsafe { Box::from_raw(handle) });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn audible_stress_matches_reference_at_every_workload() {
        let reference = orbit_create(1, 48000, 2, 0, 0);
        assert!(!reference.is_null());
        let mut expected = [0.0_f32; 4800];
        // SAFETY: sole owner, valid output, no concurrent callbacks.
        unsafe {
            assert_eq!(orbit_render(reference, expected.as_mut_ptr(), 4800), 4800);
            orbit_destroy(reference);
        }
        let rms = (expected.iter().map(|s| s * s).sum::<f32>() / 4800.0).sqrt();
        assert!((rms - 0.15 / 2.0_f32.sqrt()).abs() < 1e-5);

        for (algorithm, execution) in [(0, 0), (1, 0), (2, 0), (0, 1), (1, 1), (2, 1)] {
            for voices in [1, 32, 128, 256, 512] {
                let handle = orbit_create(voices, 48000, 1, algorithm, execution);
                assert!(!handle.is_null());
                let mut actual = [0.0_f32; 4800];
                // SAFETY: sole owner, valid output, no concurrent callbacks.
                unsafe {
                    let Source::Stress(engine) = &(*handle).source else {
                        panic!("expected stress source");
                    };
                    assert_eq!(engine.kernel_count(), voices as usize * 3);
                    assert_eq!(orbit_fused_chain_count(handle), voices * execution);
                    assert_eq!(orbit_render(handle, actual.as_mut_ptr(), 4800), 4800);
                    orbit_destroy(handle);
                }
                let peak = actual.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
                assert!((peak - 0.15).abs() < 1e-5);
                for (sample, reference) in actual.iter().zip(expected) {
                    assert!((sample - reference).abs() < 1e-5);
                }
            }
        }
        assert!(orbit_create(32, 48000, 2, 0, 0).is_null());
    }

    #[test]
    fn score_bridge_matches_prepared_timeline_through_pause_and_tail() {
        let patch = workload(1);
        let patch_json = serde_json::to_vec(&patch).unwrap();
        let score_json = br#"{"bpm":120,"tracks":[{"voice":{"kind":"gain","pitch_node":"osc0","gain_node":"gain0"},"notes":[{"tick":0,"duration_ticks":10,"midi":60,"velocity":20}]}]}"#;
        let score: Score = serde_json::from_slice(score_json).unwrap();
        let events = score.compile(48000, 300).unwrap();
        let engine = Engine::prepare(&patch, 48000.0, 300).unwrap();
        let mut reference = Timeline::prepare(engine, &events).unwrap();
        let mut expected = [0.0; 300];
        reference.render(&mut expected).unwrap();
        let mut control = std::ptr::null_mut();
        let mut output = [42.0; 320];
        // SAFETY: valid local input/output buffers, distinct owned handles,
        // serialized calls and teardown after rendering.
        unsafe {
            let audio = orbit_create_score(
                patch_json.as_ptr(),
                patch_json.len(),
                score_json.as_ptr(),
                score_json.len(),
                48000,
                300,
                &mut control,
            );
            assert!(!audio.is_null());
            assert!(!control.is_null());
            assert_eq!(orbit_render(audio, output.as_mut_ptr(), 320), 0);
            assert_eq!(output, [0.0; 320]);
            assert!(orbit_submit(control, 1));
            assert_eq!(orbit_render(audio, output.as_mut_ptr(), 127), 127);
            assert_eq!(output[..127], expected[..127]);
            assert_eq!(orbit_poll_ack(control), 1);
            assert!(orbit_submit(control, 2));
            assert_eq!(orbit_render(audio, output.as_mut_ptr(), 320), 0);
            assert_eq!(output, [0.0; 320]);
            assert_eq!(orbit_poll_ack(control), 1);
            assert!(orbit_submit(control, 1));
            assert_eq!(orbit_render(audio, output.as_mut_ptr(), 320), 173);
            assert_eq!(output[..173], expected[127..]);
            assert_eq!(output[173..], [0.0; 147]);
            assert_eq!(orbit_poll_ack(control), 1);
            orbit_destroy(audio);
            orbit_destroy_controller(control);
        }
    }

    #[test]
    fn bridge_preserves_signal_across_variable_blocks() {
        let handle = orbit_create(4, 48000, 0, 0, 0);
        assert!(!handle.is_null());
        let mut actual = [0.0; 257];
        let mut reference =
            Engine::prepare_with_sine(&workload(4), 48000.0, 257, SineAlgorithm::Direct).unwrap();
        let mut expected = [0.0; 257];
        reference.render(&mut expected).unwrap();
        // SAFETY: valid local buffers, sole owner, no concurrent callbacks.
        unsafe {
            assert_eq!(orbit_render(handle, actual.as_mut_ptr(), 127), 127);
            assert_eq!(orbit_render(handle, actual[127..].as_mut_ptr(), 130), 130);
            orbit_destroy(handle);
        }
        assert_eq!(actual, expected);
    }
}
