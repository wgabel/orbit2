//! C ABI adapter: C++ owns the handle, Rust owns DSP state and scratch storage.
use orbit_core::dsp::{Engine, ExecutionMode, SineAlgorithm};
use orbit_core::graph::NodeKind;
use orbit_stress_common::workload;

const CHUNK: usize = 128;

pub struct Renderer {
    engine: Engine,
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
    Box::into_raw(Box::new(Renderer {
        engine,
        scratch: [0.0; CHUNK],
    }))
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
    unsafe { (*handle).engine.fused_chain_count() as u32 }
}

/// Render into caller-owned mono storage without allocating. Return false on invalid input.
///
/// # Safety
/// Handle must be live and exclusively owned by this callback. Output must be
/// writable for frames floats, non-overlapping with the handle, and non-null.
#[no_mangle]
pub unsafe extern "C" fn orbit_render(
    handle: *mut Renderer,
    output: *mut f32,
    frames: u32,
) -> bool {
    if handle.is_null() || output.is_null() || frames > 65536 {
        return false;
    }
    // SAFETY: the C++ owner guarantees these conditions until stream closure.
    let renderer = unsafe { &mut *handle };
    let output = unsafe { std::slice::from_raw_parts_mut(output, frames as usize) };
    for chunk in output.chunks_mut(CHUNK) {
        let scratch = &mut renderer.scratch[..chunk.len()];
        if renderer.engine.render(scratch).is_err() {
            output.fill(0.0);
            return false;
        }
        chunk.copy_from_slice(scratch);
    }
    true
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
            assert!(orbit_render(reference, expected.as_mut_ptr(), 4800));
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
                    assert_eq!((*handle).engine.kernel_count(), voices as usize * 3);
                    assert_eq!(orbit_fused_chain_count(handle), voices * execution);
                    assert!(orbit_render(handle, actual.as_mut_ptr(), 4800));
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
            assert!(orbit_render(handle, actual.as_mut_ptr(), 127));
            assert!(orbit_render(handle, actual[127..].as_mut_ptr(), 130));
            orbit_destroy(handle);
        }
        assert_eq!(actual, expected);
    }
}
