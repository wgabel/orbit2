//! C ABI adapter: C++ owns the handle, Rust owns DSP state and scratch storage.
use orbit_core::dsp::Engine;
use orbit_core::graph::NodeKind;
use orbit_stress_common::workload;

const CHUNK: usize = 128;

pub struct Renderer {
    engine: Engine,
    scratch: [f32; CHUNK],
}

/// Allocate on the control thread. Null means invalid arguments or preparation failure.
#[no_mangle]
pub extern "C" fn orbit_create(voices: u32, rate: u32, mode: u32) -> *mut Renderer {
    if !(1..=512).contains(&voices) || rate == 0 || mode > 2 || (mode == 2 && voices != 1) {
        return std::ptr::null_mut();
    }
    // Mode 0 preserves the original cross-platform workload. Mode 1 raises
    // its maximum amplitude to 0.20. Mode 2 is a single 880 Hz reference
    // tone at 0.15 peak, independent of the stress workload.
    let mut patch = workload(voices);
    for node in &mut patch.nodes {
        match (mode, node.kind) {
            (1, NodeKind::Gain) => {
                node.parameters
                    .insert("gain".into(), 0.20 / f64::from(voices));
            }
            (2, NodeKind::Gain) => {
                node.parameters.insert("gain".into(), 0.15);
            }
            (2, NodeKind::Oscillator) => {
                node.parameters.insert("frequency".into(), 880.0);
            }
            _ => {}
        }
    }
    let Ok(engine) = Engine::prepare(&patch, f64::from(rate), CHUNK) else {
        return std::ptr::null_mut();
    };
    Box::into_raw(Box::new(Renderer {
        engine,
        scratch: [0.0; CHUNK],
    }))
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
    fn reference_and_boost_generate_bounded_nonzero_audio() {
        for (voices, mode, limit) in [(1, 2, 0.15), (32, 1, 0.20)] {
            let handle = orbit_create(voices, 48000, mode);
            assert!(!handle.is_null());
            let mut output = [0.0_f32; 4800];
            // SAFETY: sole owner, valid output, no concurrent callbacks.
            unsafe {
                assert!(orbit_render(handle, output.as_mut_ptr(), 4800));
                orbit_destroy(handle);
            }
            let peak = output.iter().map(|s| s.abs()).fold(0.0_f32, f32::max);
            assert!(peak > 0.01 && peak <= limit + 1e-6);
            if mode == 2 {
                let rms = (output.iter().map(|s| s * s).sum::<f32>() / 4800.0).sqrt();
                assert!((rms - 0.15 / 2.0_f32.sqrt()).abs() < 1e-5);
            }
        }
        assert!(orbit_create(32, 48000, 2).is_null());
    }

    #[test]
    fn bridge_preserves_signal_across_variable_blocks() {
        let handle = orbit_create(4, 48000, 0);
        assert!(!handle.is_null());
        let mut actual = [0.0; 257];
        let mut reference = Engine::prepare(&workload(4), 48000.0, 257).unwrap();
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
