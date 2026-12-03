//! Prepared mono DSP prototype. Preparation allocates; rendering does not.
use crate::graph::{Node, NodeKind, Patch, ValidationError};
use std::collections::BTreeMap;

#[derive(Debug)]
pub enum PrepareError {
    InvalidGraph(ValidationError),
    InvalidSampleRate,
    InvalidBlockSize,
    FrequencyAboveNyquist,
}

#[derive(Debug, PartialEq, Eq)]
pub struct BlockTooLarge;

enum Kernel {
    Sine { phase: f64, step: f64 },
    Gain { input: Option<usize>, gain: f32 },
    Output { input: Option<usize> },
}

/// Owns mutable kernel state and scratch buffers. Move to the audio owner after
/// preparation; callers must serialize rendering and retire it off the callback.
pub struct Engine {
    kernels: Vec<Kernel>,
    buffers: Vec<Vec<f32>>,
    max_frames: usize,
}

impl Engine {
    /// Validates and prepares reachable nodes in dependency order. Mono outputs
    /// are summed without clipping. Unconnected inputs produce silence.
    /// Supports the current single-input, acyclic graph contract only.
    pub fn prepare(
        patch: &Patch,
        sample_rate: f64,
        max_frames: usize,
    ) -> Result<Self, PrepareError> {
        patch.validate().map_err(PrepareError::InvalidGraph)?;
        if !sample_rate.is_finite() || sample_rate <= 0.0 {
            return Err(PrepareError::InvalidSampleRate);
        }
        if max_frames == 0 {
            return Err(PrepareError::InvalidBlockSize);
        }
        let nodes: BTreeMap<_, _> = patch
            .nodes
            .iter()
            .map(|node| (node.id.as_str(), node))
            .collect();
        let inputs: BTreeMap<_, _> = patch
            .connections
            .iter()
            .map(|edge| (edge.to.node.as_str(), edge.from.node.as_str()))
            .collect();
        let mut indices = BTreeMap::new();
        let mut kernels = Vec::new();

        for output in patch.nodes.iter().filter(|n| n.kind == NodeKind::Output) {
            let mut chain = Vec::new();
            let mut id = output.id.as_str();
            while !indices.contains_key(id) {
                chain.push(id);
                match inputs.get(id) {
                    Some(&source) => id = source,
                    None => break,
                }
            }
            for id in chain.into_iter().rev() {
                let node = nodes[id];
                let input = inputs.get(id).map(|source| indices[source]);
                let kernel = match node.kind {
                    NodeKind::Oscillator => {
                        let frequency = parameter(node, "frequency");
                        if frequency >= sample_rate / 2.0 {
                            return Err(PrepareError::FrequencyAboveNyquist);
                        }
                        Kernel::Sine {
                            phase: 0.0,
                            step: frequency / sample_rate,
                        }
                    }
                    NodeKind::Gain => Kernel::Gain {
                        input,
                        gain: parameter(node, "gain") as f32,
                    },
                    NodeKind::Output => Kernel::Output { input },
                };
                indices.insert(id, kernels.len());
                kernels.push(kernel);
            }
        }
        let buffers = vec![vec![0.0; max_frames]; kernels.len()];
        Ok(Self {
            kernels,
            buffers,
            max_frames,
        })
    }

    /// Overwrites caller-owned mono samples. Preserves oscillator phase between
    /// blocks. Oversized blocks leave output and state untouched. No allocation,
    /// locking, graph lookup or IO occurs in this method.
    pub fn render(&mut self, output: &mut [f32]) -> Result<(), BlockTooLarge> {
        let frames = output.len();
        if frames > self.max_frames {
            return Err(BlockTooLarge);
        }
        output.fill(0.0);
        for (index, kernel) in self.kernels.iter_mut().enumerate() {
            let (previous, current) = self.buffers.split_at_mut(index);
            let block = &mut current[0][..frames];
            match kernel {
                Kernel::Sine { phase, step } => {
                    for sample in block {
                        *sample = (*phase * std::f64::consts::TAU).sin() as f32;
                        *phase = (*phase + *step).fract();
                    }
                }
                Kernel::Gain { input, gain } => match input {
                    Some(source) => {
                        for (sample, value) in block.iter_mut().zip(&previous[*source][..frames]) {
                            *sample = value * *gain;
                        }
                    }
                    None => block.fill(0.0),
                },
                Kernel::Output { input } => {
                    if let Some(source) = input {
                        for (sample, value) in output.iter_mut().zip(&previous[*source][..frames]) {
                            *sample += value;
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// Count of reachable prepared kernels, including output sinks.
    pub fn kernel_count(&self) -> usize {
        self.kernels.len()
    }
}

fn parameter(node: &Node, id: &str) -> f64 {
    node.parameters.get(id).copied().unwrap_or_else(|| {
        node.kind
            .spec()
            .parameters
            .iter()
            .find(|spec| spec.id == id)
            .expect("kernel parameter must exist in catalog")
            .default
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn patch() -> Patch {
        serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"out","kind":"output"},
                    {"id":"gain","kind":"gain","parameters":{"gain":0.5}},
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"unused","kind":"oscillator"}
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
    fn schedules_reachable_nodes_and_preserves_phase() {
        let mut engine = Engine::prepare(&patch(), 48000.0, 4).unwrap();
        assert_eq!(engine.kernel_count(), 3);
        let mut first = [0.0; 3];
        let mut second = [0.0; 3];
        engine.render(&mut first).unwrap();
        engine.render(&mut second).unwrap();
        for (actual, expected) in first
            .into_iter()
            .chain(second)
            .zip([0.0, 0.5, 0.0, -0.5, 0.0, 0.5])
        {
            assert!((actual - expected).abs() < 1e-6);
        }
    }

    #[test]
    fn oversized_block_does_not_advance_state() {
        let mut engine = Engine::prepare(&patch(), 48000.0, 2).unwrap();
        let mut oversized = [1.0; 3];
        assert_eq!(engine.render(&mut oversized), Err(BlockTooLarge));
        assert_eq!(oversized, [1.0; 3]);
        let mut valid = [0.0; 2];
        engine.render(&mut valid).unwrap();
        assert_eq!(valid, [0.0, 0.5]);
    }

    #[test]
    fn empty_patch_renders_silence() {
        let mut engine = Engine::prepare(&Patch::default(), 48000.0, 4).unwrap();
        let mut output = [1.0; 4];
        engine.render(&mut output).unwrap();
        assert_eq!(output, [0.0; 4]);
    }
}
