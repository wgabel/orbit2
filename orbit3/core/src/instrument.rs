//! Precompiled physical instrument adapter. No Faust compiler at runtime.
#[allow(
    dead_code,
    unused_imports,
    unused_variables,
    unused_mut,
    unused_parens,
    non_snake_case,
    non_camel_case_types,
    non_upper_case_globals,
    unexpected_cfgs,
    clippy::all
)]
mod generated {
    include!(concat!(env!("OUT_DIR"), "/marimba.rs"));
}

/// Owns the generated model and input scratch buffers. Preparation allocates;
/// the audio owner calls render exclusively, with blocks within prepared capacity.
pub(crate) struct Marimba {
    dsp: Box<generated::MarimbaDsp>,
    frequency: Vec<f32>,
    excitation: Vec<f32>,
    gate: bool,
    strike_pending: bool,
}

impl Marimba {
    pub(crate) fn new(rate: i32, frames: usize, frequency: f32, gate: bool) -> Self {
        assert_eq!(generated::FAUST_INPUTS, 2);
        assert_eq!(generated::FAUST_OUTPUTS, 1);
        let mut dsp = Box::new(generated::MarimbaDsp::new());
        dsp.init(rate);
        Self {
            dsp,
            frequency: vec![frequency; frames],
            excitation: vec![0.0; frames],
            gate,
            strike_pending: gate,
        }
    }

    /// Retunes the model without clearing resonator state or allocating.
    pub(crate) fn set_frequency(&mut self, value: f32) {
        self.frequency.fill(value);
    }

    /// Rising edges schedule a one-sample impulse at the next nonempty block.
    /// Holding the gate high does not repeatedly excite the instrument.
    pub(crate) fn set_gate(&mut self, value: bool) {
        self.strike_pending |= value && !self.gate;
        self.gate = value;
    }

    /// Output storage is owned by the caller. No heap operations or IO.
    pub(crate) fn render(&mut self, output: &mut [f32]) {
        let frames = output.len();
        if frames == 0 {
            return;
        }
        let excitation = &mut self.excitation[..frames];
        excitation.fill(0.0);
        if self.strike_pending {
            excitation[0] = 1.0;
            self.strike_pending = false;
        }
        self.dsp.compute(
            frames,
            &[&self.frequency[..frames], &excitation[..]],
            &mut [output],
        );
    }
}
