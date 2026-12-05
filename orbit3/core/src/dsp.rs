//! Prepared mono DSP prototype. Preparation allocates; rendering does not.
use crate::composite::{expand, Bindings, MacroMember, Member};
use crate::graph::{valid_modulation_amount, Endpoint, Node, NodeKind, Patch, ValidationError};
#[cfg(feature = "faust-instruments")]
use crate::instrument::Marimba;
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

/// A copyable address resolved before transferring an engine to its audio owner.
/// Valid only for the prepared plan that produced it; discard on graph replacement.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ParameterTarget {
    address: ParameterAddress,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ParameterAddress {
    Primitive(PrimitiveTarget),
    Macro(usize),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct PrimitiveTarget {
    index: usize,
    kind: NodeKind,
    parameter: usize,
}

#[derive(Clone, Copy)]
struct ResolvedMacroMember {
    target: PrimitiveTarget,
    mapping: MacroMember,
}

struct PreparedMacro {
    spec: &'static crate::graph::ParameterSpec,
    members: Vec<ResolvedMacroMember>,
}

#[derive(Debug, PartialEq, Eq)]
pub enum ParameterError {
    UnknownTarget,
    OutOfRange,
    FrequencyAboveNyquist,
}

/// Selectable oscillator calculation for controlled performance comparisons.
/// All strategies preserve the same independent phase and parameter state.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SineAlgorithm {
    Direct,
    InterpolatedTable,
    FixedPointTable,
}

/// Execution strategy selected during preparation, not during parameter edits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExecutionMode {
    Separate,
    FusedChains,
}

/// Scratch storage strategy. Dedicated retains the original one-slot-per-node
/// allocation for comparisons; Reuse assigns slots by their last consumer.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BufferMode {
    Dedicated,
    Reuse,
}

#[derive(Clone, Copy)]
enum RenderStep {
    Single(usize),
    SineGainOutput(usize),
}

const TABLE_BITS: u32 = 12;
const TABLE_SIZE: usize = 1 << TABLE_BITS;
const PHASE_SCALE: f64 = 18446744073709551616.0; // 2^64

/// Convert a validated nonnegative frequency ratio (below Nyquist) once,
/// outside the sample loop. Rounding error is at most half a phase unit.
fn fixed_step(ratio: f64) -> u64 {
    (ratio * PHASE_SCALE).round() as u64
}

/// Immutable table owned by a prepared engine, shared by its oscillator kernels.
/// Preparation allocates; lookup performs no allocation or synchronization.
struct SineTable(Box<[f32]>);

impl SineTable {
    fn new() -> Self {
        Self(
            (0..=TABLE_SIZE)
                .map(|i| {
                    if i == TABLE_SIZE {
                        0.0
                    } else {
                        (i as f64 * std::f64::consts::TAU / TABLE_SIZE as f64).sin() as f32
                    }
                })
                .collect(),
        )
    }

    /// Requires phase in [0, 1). The extra endpoint permits wrap interpolation.
    #[inline]
    fn sample(&self, phase: f64) -> f32 {
        let position = phase * TABLE_SIZE as f64;
        let index = position as usize;
        let fraction = (position - index as f64) as f32;
        let left = self.0[index];
        left + (self.0[index + 1] - left) * fraction
    }

    /// The high bits address the table; the next 24 bits interpolate.
    /// Integer overflow wraps phase exactly once per cycle.
    #[inline]
    fn sample_fixed(&self, phase: u64) -> f32 {
        const FRACTION_BITS: u32 = 24;
        let index = (phase >> (64 - TABLE_BITS)) as usize;
        let fraction_bits =
            (phase >> (64 - TABLE_BITS - FRACTION_BITS)) & ((1 << FRACTION_BITS) - 1);
        let fraction = fraction_bits as f32 * (1.0 / (1 << FRACTION_BITS) as f32);
        let left = self.0[index];
        left + (self.0[index + 1] - left) * fraction
    }
}

/// A resolved edge address, valid only for the engine that returned it.
/// Resolve on the control thread, apply on the exclusive audio owner.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ModulationTarget {
    kernel: usize,
    source: usize,
}

struct ModulationSource {
    input: usize,
    amount: f64,
}

/// Shared bounded audio-rate parameter modulation. Base, depth and limit
/// use the consumer's units (cycles/sample for frequency, linear gain for gain).
/// Source order is fixed at preparation; only amounts and values are editable.
struct ParameterModulation {
    sources: Vec<ModulationSource>,
    base: f64,
    depth: f64,
}

impl ParameterModulation {
    /// Sum independently bounded bipolar sources in document order. The
    /// caller-owned scratch is reused for every modulated kernel, never allocated
    /// during rendering. The final parameter, not the sum, is clamped.
    fn mix(&self, scratch: &mut [f64], buffers: &[Vec<f32>], slots: &[usize]) {
        scratch.fill(0.0);
        for source in &self.sources {
            if source.amount == 0.0 {
                continue;
            }
            for (sum, &sample) in scratch.iter_mut().zip(&buffers[slots[source.input]]) {
                let signal = if sample.is_finite() {
                    f64::from(sample).clamp(-1.0, 1.0)
                } else {
                    0.0
                };
                *sum += source.amount * signal;
            }
        }
    }

    #[inline]
    fn value(&self, signal: f64, maximum: f64) -> f64 {
        (self.base + self.depth * signal).clamp(0.0, maximum)
    }
}

/// An explicit slow control generator. Evaluate sine once per 32 samples and
/// interpolate a continuous ramp; phase and ramp state survive arbitrary block
/// boundaries. Frequency edits begin a new ramp from the current value without
/// resetting phase. All output storage belongs to the prepared engine.
const CONTROL_INTERVAL: usize = 32;

struct ControlSine {
    phase: u64,
    step: u64,
    value: f64,
    delta: f64,
    remaining: usize,
}

impl ControlSine {
    fn new(ratio: f64) -> Self {
        Self {
            phase: 0,
            step: fixed_step(ratio),
            value: 0.0,
            delta: 0.0,
            remaining: 0,
        }
    }

    fn set_frequency(&mut self, ratio: f64) {
        self.step = fixed_step(ratio);
        self.remaining = 0;
    }

    /// Sample the mixed modulation at persistent control boundaries.
    /// Hold frequency for the following interval; reuse the ordinary ramp.
    /// Input/output lengths match; render partitioning cannot change timing.
    fn render_modulated(
        &mut self,
        output: &mut [f32],
        signal: &[f64],
        modulation: &ParameterModulation,
        sample_rate: f64,
    ) {
        let maximum = 20.0_f64.min((sample_rate / (2.0 * CONTROL_INTERVAL as f64)).next_down());
        let mut offset = 0;
        while offset < output.len() {
            if self.remaining == 0 {
                self.set_frequency(modulation.value(signal[offset], maximum) / sample_rate);
            }
            let count = output
                .len()
                .saturating_sub(offset)
                .min(if self.remaining == 0 {
                    CONTROL_INTERVAL
                } else {
                    self.remaining
                });
            self.render(&mut output[offset..offset + count]);
            offset += count;
        }
    }

    /// The fixed phase clock is independent of render partitioning. Recompute
    /// the next endpoint only at control boundaries, or after a frequency edit.
    fn render(&mut self, mut output: &mut [f32]) {
        while !output.is_empty() {
            if self.remaining == 0 {
                let end = self
                    .phase
                    .wrapping_add(self.step.wrapping_mul(CONTROL_INTERVAL as u64));
                let target = (end as f64 / PHASE_SCALE * std::f64::consts::TAU).sin();
                self.delta = (target - self.value) / CONTROL_INTERVAL as f64;
                self.remaining = CONTROL_INTERVAL;
            }
            let count = output.len().min(self.remaining);
            let (block, tail) = output.split_at_mut(count);
            for sample in block {
                *sample = self.value as f32;
                self.value += self.delta;
            }
            self.phase = self
                .phase
                .wrapping_add(self.step.wrapping_mul(count as u64));
            self.remaining -= count;
            output = tail;
        }
    }
}

enum Kernel {
    Sine {
        phase: f64,
        step: f64,
    },
    FixedSine {
        phase: u64,
        step: u64,
    },
    ModulatedSine {
        phase: f64,
        modulation: ParameterModulation,
    },
    ModulatedFixedSine {
        phase: u64,
        modulation: ParameterModulation,
    },
    Gain {
        input: Option<usize>,
        gain: f32,
    },
    ModulatedGain {
        input: Option<usize>,
        modulation: ParameterModulation,
        depth_scale: Option<usize>,
    },
    Output {
        input: Option<usize>,
    },
    Lfo(ControlSine),
    ModulatedLfo {
        lfo: ControlSine,
        modulation: ParameterModulation,
    },
    ControlValue(ParameterModulation),
    #[cfg(feature = "faust-instruments")]
    Marimba(Box<Marimba>),
}

/// Enumerate all input readers, including two ports sharing a source.
/// Used off-thread by both fusion and scratch planning. Count each port
/// separately so a source remains live until every reader has finished.
fn inputs(kernel: &Kernel) -> impl Iterator<Item = usize> + '_ {
    let (audio, scale, sources): (_, _, &[ModulationSource]) = match kernel {
        Kernel::Gain { input, .. } | Kernel::Output { input } => (*input, None, &[]),
        Kernel::ModulatedSine { modulation, .. }
        | Kernel::ModulatedFixedSine { modulation, .. }
        | Kernel::ModulatedLfo { modulation, .. }
        | Kernel::ControlValue(modulation) => (None, None, &modulation.sources),
        Kernel::ModulatedGain {
            input,
            modulation,
            depth_scale,
        } => (*input, *depth_scale, &modulation.sources),
        _ => (None, None, &[]),
    };
    audio
        .into_iter()
        .chain(scale)
        .chain(sources.iter().map(|source| source.input))
}

/// Build the schedule once. Only contiguous, unshared oscillator/gain/output
/// chains qualify. Keep original kernel indices and output summation order.
/// Fan-out and all other topologies use the existing independent steps.
fn render_steps(kernels: &[Kernel], mode: ExecutionMode) -> Vec<RenderStep> {
    let mut consumers = vec![0_usize; kernels.len()];
    for kernel in kernels {
        for source in inputs(kernel) {
            consumers[source] += 1;
        }
    }
    let mut steps = Vec::with_capacity(kernels.len());
    let mut i = 0;
    while i < kernels.len() {
        let eligible = mode == ExecutionMode::FusedChains
            && consumers[i] == 1
            && consumers.get(i + 1) == Some(&1)
            && matches!(
                kernels.get(i..i + 3),
                Some([
                    Kernel::Sine { .. } | Kernel::FixedSine { .. },
                    Kernel::Gain { input: Some(a), .. },
                    Kernel::Output { input: Some(b) }
                ]) if *a == i && *b == i + 1
            );
        if eligible {
            steps.push(RenderStep::SineGainOutput(i));
            i += 3;
        } else {
            steps.push(RenderStep::Single(i));
            i += 1;
        }
    }
    steps
}

/// A slot is live through its final reader. Allocate the destination before
/// releasing the input, so separate source and destination never alias.
/// Fused steps and output sinks need no scratch. All planning is off-thread.
fn buffer_slots(kernels: &[Kernel], steps: &[RenderStep], mode: BufferMode) -> (Vec<usize>, usize) {
    if mode == BufferMode::Dedicated {
        return ((0..kernels.len()).collect(), kernels.len());
    }

    let mut remaining = vec![0_usize; kernels.len()];
    for &step in steps {
        if let RenderStep::Single(index) = step {
            for source in inputs(&kernels[index]) {
                remaining[source] += 1;
            }
        }
    }

    // Skipped slots are never indexed by the prepared render schedule.
    let mut slots = vec![usize::MAX; kernels.len()];
    let mut free = Vec::new();
    let mut count = 0;
    for &step in steps {
        let RenderStep::Single(index) = step else {
            continue;
        };
        if !matches!(kernels[index], Kernel::Output { .. }) {
            slots[index] = free.pop().unwrap_or_else(|| {
                let slot = count;
                count += 1;
                slot
            });
        }
        for source in inputs(&kernels[index]) {
            remaining[source] -= 1;
            if remaining[source] == 0 {
                free.push(slots[source]);
            }
        }
    }
    (slots, count)
}

/// Owns mutable kernel state and scratch buffers. Move to the audio owner after
/// preparation; callers must serialize rendering and retire it off the callback.
pub struct Engine {
    kernels: Vec<Kernel>,
    steps: Vec<RenderStep>,
    buffers: Vec<Vec<f32>>,
    modulation_scratch: Vec<f64>,
    slots: Vec<usize>,
    max_frames: usize,
    sine_table: Option<SineTable>,
    sample_rate: f64,
    indices: BTreeMap<String, usize>,
    bindings: Bindings,
    macro_indices: BTreeMap<String, BTreeMap<&'static str, usize>>,
    macros: Vec<PreparedMacro>,
}

impl Engine {
    /// Validates and prepares reachable nodes in dependency order. Mono outputs
    /// are summed without clipping. Unconnected inputs produce silence.
    /// Defaults to measured fixed-point sine, eligible fusion and scratch reuse.
    /// Supports acyclic graphs with multiple sources on modulation ports.
    pub fn prepare(
        patch: &Patch,
        sample_rate: f64,
        max_frames: usize,
    ) -> Result<Self, PrepareError> {
        Self::prepare_with_storage(
            patch,
            sample_rate,
            max_frames,
            SineAlgorithm::FixedPointTable,
            ExecutionMode::FusedChains,
            BufferMode::Reuse,
        )
    }

    /// Selects the oscillator algorithm at preparation time, never in the
    /// callback. Uses separate steps and dedicated scratch for comparisons.
    pub fn prepare_with_sine(
        patch: &Patch,
        sample_rate: f64,
        max_frames: usize,
        algorithm: SineAlgorithm,
    ) -> Result<Self, PrepareError> {
        Self::prepare_with_options(
            patch,
            sample_rate,
            max_frames,
            algorithm,
            ExecutionMode::Separate,
        )
    }

    /// Prepare a fixed execution schedule without changing document or parameter
    /// identity. Fusion is opt-in; buffers are retained for controlled comparison.
    pub fn prepare_with_options(
        patch: &Patch,
        sample_rate: f64,
        max_frames: usize,
        algorithm: SineAlgorithm,
        mode: ExecutionMode,
    ) -> Result<Self, PrepareError> {
        Self::prepare_with_storage(
            patch,
            sample_rate,
            max_frames,
            algorithm,
            mode,
            BufferMode::Dedicated,
        )
    }

    /// Choose scratch lifetime reuse without changing kernel identities, state,
    /// processing order or numerical operations. No allocation during render.
    pub fn prepare_with_storage(
        patch: &Patch,
        sample_rate: f64,
        max_frames: usize,
        algorithm: SineAlgorithm,
        mode: ExecutionMode,
        storage: BufferMode,
    ) -> Result<Self, PrepareError> {
        let (patch, bindings) = expand(patch).map_err(PrepareError::InvalidGraph)?;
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
        let mut inputs: BTreeMap<_, Vec<_>> = BTreeMap::new();
        for edge in &patch.connections {
            inputs
                .entry((edge.to.node.as_str(), edge.to.port.as_str()))
                .or_default()
                .push(edge);
        }
        let mut indices = BTreeMap::new();
        let mut kernels = Vec::new();

        for output in patch.nodes.iter().filter(|n| n.kind == NodeKind::Output) {
            // Iterative postorder traversal of the validated DAG. Preserve
            // output and catalog-port order; prepare shared producers once.
            let mut pending = vec![(output.id.as_str(), false)];
            while let Some((id, expanded)) = pending.pop() {
                if indices.contains_key(id) {
                    continue;
                }
                let node = nodes[id];
                if !expanded {
                    pending.push((id, true));
                    for port in node.kind.spec().inputs.iter().rev() {
                        if let Some(edges) = inputs.get(&(id, port.id)) {
                            for edge in edges.iter().rev() {
                                let source = edge.from.node.as_str();
                                if !indices.contains_key(source) {
                                    pending.push((source, false));
                                }
                            }
                        }
                    }
                    continue;
                }
                let source = |port: &str| {
                    inputs
                        .get(&(id, port))
                        .map(|edges| indices[edges[0].from.node.as_str()])
                };
                let modulation_sources = |port: &str| {
                    inputs.get(&(id, port)).map(|edges| {
                        edges
                            .iter()
                            .map(|edge| ModulationSource {
                                input: indices[edge.from.node.as_str()],
                                amount: edge.amount,
                            })
                            .collect()
                    })
                };
                let kernel = match node.kind {
                    NodeKind::Oscillator => {
                        let frequency = parameter(node, "frequency");
                        if frequency >= sample_rate / 2.0 {
                            return Err(PrepareError::FrequencyAboveNyquist);
                        }
                        if let Some(sources) = modulation_sources("frequency_in") {
                            let modulation = ParameterModulation {
                                sources,
                                base: frequency / sample_rate,
                                depth: parameter(node, "frequency_depth") / sample_rate,
                            };
                            if algorithm == SineAlgorithm::FixedPointTable {
                                Kernel::ModulatedFixedSine {
                                    phase: 0,
                                    modulation,
                                }
                            } else {
                                Kernel::ModulatedSine {
                                    phase: 0.0,
                                    modulation,
                                }
                            }
                        } else if algorithm == SineAlgorithm::FixedPointTable {
                            Kernel::FixedSine {
                                phase: 0,
                                step: fixed_step(frequency / sample_rate),
                            }
                        } else {
                            Kernel::Sine {
                                phase: 0.0,
                                step: frequency / sample_rate,
                            }
                        }
                    }
                    NodeKind::Gain => {
                        let input = source("audio_in");
                        let gain = parameter(node, "gain");
                        let depth_scale = source("depth_scale_in");
                        let sources = modulation_sources("gain_in");
                        if sources.is_some() || depth_scale.is_some() {
                            Kernel::ModulatedGain {
                                input,
                                modulation: ParameterModulation {
                                    sources: sources.unwrap_or_default(),
                                    base: gain,
                                    depth: parameter(node, "gain_depth"),
                                },
                                depth_scale,
                            }
                        } else {
                            Kernel::Gain {
                                input,
                                gain: gain as f32,
                            }
                        }
                    }
                    NodeKind::Output => Kernel::Output {
                        input: source("audio_in"),
                    },
                    NodeKind::Tremolo | NodeKind::Pulse | NodeKind::FmVoice => {
                        unreachable!("composites must be expanded")
                    }
                    NodeKind::Lfo => {
                        let frequency = parameter(node, "frequency");
                        if frequency >= sample_rate / (2.0 * CONTROL_INTERVAL as f64) {
                            return Err(PrepareError::FrequencyAboveNyquist);
                        }
                        let lfo = ControlSine::new(frequency / sample_rate);
                        if let Some(sources) = modulation_sources("frequency_in") {
                            Kernel::ModulatedLfo {
                                lfo,
                                modulation: ParameterModulation {
                                    sources,
                                    base: frequency,
                                    depth: parameter(node, "frequency_depth"),
                                },
                            }
                        } else {
                            Kernel::Lfo(lfo)
                        }
                    }
                    NodeKind::ControlValue => Kernel::ControlValue(ParameterModulation {
                        sources: modulation_sources("value_in").unwrap_or_default(),
                        base: parameter(node, "value"),
                        depth: 1.0,
                    }),
                    #[cfg(feature = "faust-instruments")]
                    NodeKind::Marimba => {
                        if !matches!(sample_rate, 44100.0 | 48000.0) {
                            return Err(PrepareError::InvalidSampleRate);
                        }
                        Kernel::Marimba(Box::new(Marimba::new(
                            sample_rate as i32,
                            max_frames,
                            parameter(node, "frequency") as f32,
                            parameter(node, "gate") >= 0.5,
                        )))
                    }
                };
                indices.insert(id, kernels.len());
                kernels.push(kernel);
            }
        }
        let steps = render_steps(&kernels, mode);
        let (slots, count) = buffer_slots(&kernels, &steps, storage);
        let buffers = vec![vec![0.0; max_frames]; count];
        let modulation_scratch = if kernels.iter().any(|kernel| {
            matches!(
                kernel,
                Kernel::ModulatedSine { .. }
                    | Kernel::ModulatedFixedSine { .. }
                    | Kernel::ModulatedGain { .. }
                    | Kernel::ModulatedLfo { .. }
                    | Kernel::ControlValue(_)
            )
        }) {
            vec![0.0; max_frames]
        } else {
            Vec::new()
        };
        let mut engine = Self {
            kernels,
            steps,
            buffers,
            modulation_scratch,
            slots,
            max_frames,
            sine_table: match algorithm {
                SineAlgorithm::Direct => None,
                SineAlgorithm::InterpolatedTable | SineAlgorithm::FixedPointTable => {
                    Some(SineTable::new())
                }
            },
            sample_rate,
            indices: indices
                .into_iter()
                .map(|(id, i)| (id.to_owned(), i))
                .collect(),
            bindings,
            macro_indices: BTreeMap::new(),
            macros: Vec::new(),
        };
        engine.prepare_macros();
        Ok(engine)
    }

    /// Resolve reachable macros once, before transferring audio ownership.
    /// A macro is available only if all of its primitive targets are reachable.
    fn prepare_macros(&mut self) {
        for (node, spec, definition, ids) in self.bindings.macros() {
            let members: Option<Vec<_>> = definition
                .members
                .iter()
                .map(|&mapping| {
                    let target =
                        self.primitive_target(&ids[mapping.component], mapping.parameter)?;
                    Some(ResolvedMacroMember { target, mapping })
                })
                .collect();
            if let Some(members) = members {
                self.macro_indices
                    .entry(node.into())
                    .or_default()
                    .insert(spec.id, self.macros.len());
                self.macros.push(PreparedMacro { spec, members });
            }
        }
    }

    /// Resolve a reachable node's parameter on the control thread, before audio ownership.
    /// Unreachable nodes have no runtime target. No string lookup is needed when applying it.
    pub fn parameter_target(&self, node: &str, parameter: &str) -> Option<ParameterTarget> {
        if let Some(&index) = self
            .macro_indices
            .get(node)
            .and_then(|parameters| parameters.get(parameter))
        {
            return Some(ParameterTarget {
                address: ParameterAddress::Macro(index),
            });
        }
        let (node, parameter) = self.bindings.resolve(node, parameter, Member::Parameter)?;
        Some(ParameterTarget {
            address: ParameterAddress::Primitive(self.primitive_target(node, parameter)?),
        })
    }

    fn primitive_target(&self, node: &str, parameter: &str) -> Option<PrimitiveTarget> {
        let index = *self.indices.get(node)?;
        let kind = match self.kernels.get(index)? {
            Kernel::Sine { .. }
            | Kernel::FixedSine { .. }
            | Kernel::ModulatedSine { .. }
            | Kernel::ModulatedFixedSine { .. } => NodeKind::Oscillator,
            Kernel::Gain { .. } | Kernel::ModulatedGain { .. } => NodeKind::Gain,
            Kernel::Output { .. } => return None,
            Kernel::Lfo(_) | Kernel::ModulatedLfo { .. } => NodeKind::Lfo,
            Kernel::ControlValue(_) => NodeKind::ControlValue,
            #[cfg(feature = "faust-instruments")]
            Kernel::Marimba(_) => NodeKind::Marimba,
        };
        let parameter = kind
            .spec()
            .parameters
            .iter()
            .position(|p| p.id == parameter)?;
        Some(PrimitiveTarget {
            index,
            kind,
            parameter,
        })
    }

    /// Resolve a reachable modulation edge by endpoint identity. Ordinary
    /// audio edges and missing or unreachable connections return None.
    /// No string lookup is needed after resolution.
    pub fn modulation_target(&self, from: &Endpoint, to: &Endpoint) -> Option<ModulationTarget> {
        let (from_node, from_port) =
            self.bindings
                .resolve(&from.node, &from.port, Member::Output)?;
        let (to_node, to_port) = self.bindings.resolve(&to.node, &to.port, Member::Input)?;
        let kernel = *self.indices.get(to_node)?;
        let input = *self.indices.get(from_node)?;
        let source_port = if matches!(
            self.kernels.get(input)?,
            Kernel::Lfo(_) | Kernel::ModulatedLfo { .. } | Kernel::ControlValue(_)
        ) {
            "control_out"
        } else {
            "audio_out"
        };
        if from_port != source_port {
            return None;
        }
        let modulation = match (self.kernels.get(kernel)?, to_port) {
            (Kernel::ModulatedSine { modulation, .. }, "frequency_in")
            | (Kernel::ModulatedFixedSine { modulation, .. }, "frequency_in")
            | (Kernel::ModulatedGain { modulation, .. }, "gain_in")
            | (Kernel::ModulatedLfo { modulation, .. }, "frequency_in")
            | (Kernel::ControlValue(modulation), "value_in") => modulation,
            _ => return None,
        };
        let source = modulation
            .sources
            .iter()
            .position(|edge| edge.input == input)?;
        Some(ModulationTarget { kernel, source })
    }

    /// Change one signed normalized amount on the audio owner between blocks.
    /// No allocation, graph rebuild or phase reset; invalid values are rejected.
    /// Targets must come from this prepared plan. Cross-thread delivery is separate.
    pub fn set_modulation_amount(
        &mut self,
        target: ModulationTarget,
        amount: f64,
    ) -> Result<(), ParameterError> {
        if !valid_modulation_amount(amount) {
            return Err(ParameterError::OutOfRange);
        }
        let modulation = match self.kernels.get_mut(target.kernel) {
            Some(Kernel::ModulatedSine { modulation, .. })
            | Some(Kernel::ModulatedFixedSine { modulation, .. })
            | Some(Kernel::ModulatedGain { modulation, .. })
            | Some(Kernel::ModulatedLfo { modulation, .. })
            | Some(Kernel::ControlValue(modulation)) => modulation,
            _ => return Err(ParameterError::UnknownTarget),
        };
        let source = modulation
            .sources
            .get_mut(target.source)
            .ok_or(ParameterError::UnknownTarget)?;
        source.amount = amount;
        Ok(())
    }

    /// Maximum caller-owned block length established during preparation.
    pub(crate) fn max_block_frames(&self) -> usize {
        self.max_frames
    }

    /// Validate without touching DSP state. Targets are from this immutable
    /// execution plan; used by both immediate edits and scheduled preparation.
    pub(crate) fn checked_parameter_spec(
        &self,
        target: ParameterTarget,
        value: f64,
    ) -> Result<&'static crate::graph::ParameterSpec, ParameterError> {
        match target.address {
            ParameterAddress::Primitive(target) => self.checked_primitive_spec(target, value),
            ParameterAddress::Macro(index) => {
                let prepared = self
                    .macros
                    .get(index)
                    .ok_or(ParameterError::UnknownTarget)?;
                if !(prepared.spec.min..=prepared.spec.max).contains(&value) {
                    return Err(ParameterError::OutOfRange);
                }
                for member in &prepared.members {
                    self.checked_primitive_spec(member.target, member.mapping.value(value))?;
                }
                Ok(prepared.spec)
            }
        }
    }

    fn checked_primitive_spec(
        &self,
        target: PrimitiveTarget,
        value: f64,
    ) -> Result<&'static crate::graph::ParameterSpec, ParameterError> {
        let spec = target
            .kind
            .spec()
            .parameters
            .get(target.parameter)
            .ok_or(ParameterError::UnknownTarget)?;
        if !value.is_finite() || value < spec.min || value > spec.max {
            return Err(ParameterError::OutOfRange);
        }
        if target.kind == NodeKind::Oscillator
            && spec.id == "frequency"
            && value >= self.sample_rate / 2.0
        {
            return Err(ParameterError::FrequencyAboveNyquist);
        }
        if target.kind == NodeKind::Lfo
            && spec.id == "frequency"
            && value >= self.sample_rate / (2.0 * CONTROL_INTERVAL as f64)
        {
            return Err(ParameterError::FrequencyAboveNyquist);
        }
        Ok(spec)
    }

    /// Applies a value between blocks on the exclusive audio owner. No allocation,
    /// graph rebuild or phase reset. Invalid values leave state unchanged.
    /// Targets must belong to this plan. Changes are immediate; smoothing and
    /// cross-thread command delivery are separate contracts.
    pub fn set_parameter(
        &mut self,
        target: ParameterTarget,
        value: f64,
    ) -> Result<(), ParameterError> {
        self.checked_parameter_spec(target, value)?;
        match target.address {
            ParameterAddress::Primitive(target) => self.apply_primitive(target, value),
            ParameterAddress::Macro(index) => {
                // All transformed values were validated before the first write.
                // Copy each resolved binding; no heap operations or lookup.
                for i in 0..self.macros[index].members.len() {
                    let member = self.macros[index].members[i];
                    self.apply_primitive(member.target, member.mapping.value(value))
                        .expect("validated macro member belongs to this engine");
                }
                Ok(())
            }
        }
    }

    fn apply_primitive(
        &mut self,
        target: PrimitiveTarget,
        value: f64,
    ) -> Result<(), ParameterError> {
        let _spec = &target.kind.spec().parameters[target.parameter];
        match (self.kernels.get_mut(target.index), target.kind) {
            (Some(Kernel::Sine { step, .. }), NodeKind::Oscillator) => {
                if _spec.id == "frequency" {
                    *step = value / self.sample_rate;
                }
            }
            (Some(Kernel::FixedSine { step, .. }), NodeKind::Oscillator) => {
                if _spec.id == "frequency" {
                    *step = fixed_step(value / self.sample_rate);
                }
            }
            (
                Some(
                    Kernel::ModulatedSine { modulation, .. }
                    | Kernel::ModulatedFixedSine { modulation, .. },
                ),
                NodeKind::Oscillator,
            ) => {
                if _spec.id == "frequency" {
                    modulation.base = value / self.sample_rate;
                } else {
                    modulation.depth = value / self.sample_rate;
                }
            }
            (Some(Kernel::Gain { gain, .. }), NodeKind::Gain) => {
                if _spec.id == "gain" {
                    *gain = value as f32;
                }
            }
            (Some(Kernel::ModulatedGain { modulation, .. }), NodeKind::Gain) => {
                if _spec.id == "gain" {
                    modulation.base = value;
                } else {
                    modulation.depth = value;
                }
            }
            (Some(Kernel::Lfo(lfo)), NodeKind::Lfo) => {
                if _spec.id == "frequency" {
                    lfo.set_frequency(value / self.sample_rate);
                }
            }
            (Some(Kernel::ModulatedLfo { modulation, .. }), NodeKind::Lfo) => {
                if _spec.id == "frequency" {
                    modulation.base = value;
                } else {
                    modulation.depth = value;
                }
            }
            (Some(Kernel::ControlValue(modulation)), NodeKind::ControlValue) => {
                modulation.base = value;
            }
            #[cfg(feature = "faust-instruments")]
            (Some(Kernel::Marimba(model)), NodeKind::Marimba) => match _spec.id {
                "frequency" => model.set_frequency(value as f32),
                "gate" => model.set_gate(value >= 0.5),
                _ => return Err(ParameterError::UnknownTarget),
            },
            _ => return Err(ParameterError::UnknownTarget),
        }
        Ok(())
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
        for &step in &self.steps {
            let index = match step {
                RenderStep::Single(index) => index,
                RenderStep::SineGainOutput(index) => {
                    // The preparation schedule proves these three indices form
                    // an isolated chain. Keep phase and gain in original slots.
                    let [oscillator, Kernel::Gain { gain, .. }, Kernel::Output { .. }] =
                        &mut self.kernels[index..index + 3]
                    else {
                        unreachable!("invalid prepared render step");
                    };
                    match oscillator {
                        Kernel::FixedSine { phase, step } => {
                            let table = self.sine_table.as_ref().expect("fixed sine table");
                            for sample in output.iter_mut() {
                                *sample += table.sample_fixed(*phase) * *gain;
                                *phase = phase.wrapping_add(*step);
                            }
                        }
                        Kernel::Sine { phase, step } => {
                            if let Some(table) = &self.sine_table {
                                for sample in output.iter_mut() {
                                    *sample += table.sample(*phase) * *gain;
                                    *phase += *step;
                                    if *phase >= 1.0 {
                                        *phase -= 1.0;
                                    }
                                }
                            } else {
                                for sample in output.iter_mut() {
                                    let sine = (*phase * std::f64::consts::TAU).sin() as f32;
                                    *sample += sine * *gain;
                                    *phase = (*phase + *step).fract();
                                }
                            }
                        }
                        _ => unreachable!("invalid prepared oscillator"),
                    }
                    continue;
                }
            };
            let kernel = &mut self.kernels[index];
            let slot = self.slots[index];
            match kernel {
                Kernel::Sine { phase, step } => {
                    let block = &mut self.buffers[slot][..frames];
                    if let Some(table) = &self.sine_table {
                        for sample in block {
                            *sample = table.sample(*phase);
                            *phase += *step;
                            if *phase >= 1.0 {
                                *phase -= 1.0;
                            }
                        }
                    } else {
                        for sample in block {
                            *sample = (*phase * std::f64::consts::TAU).sin() as f32;
                            *phase = (*phase + *step).fract();
                        }
                    }
                }
                Kernel::FixedSine { phase, step } => {
                    let block = &mut self.buffers[slot][..frames];
                    let table = self.sine_table.as_ref().expect("fixed sine table");
                    for sample in block {
                        *sample = table.sample_fixed(*phase);
                        *phase = phase.wrapping_add(*step);
                    }
                }
                Kernel::ModulatedSine { phase, modulation } => {
                    let maximum = (20_000.0 / self.sample_rate).min(0.5_f64.next_down());
                    let source = &mut self.modulation_scratch[..frames];
                    modulation.mix(source, &self.buffers, &self.slots);
                    let destination = &mut self.buffers[slot][..frames];
                    if let Some(table) = &self.sine_table {
                        for (sample, value) in
                            destination[..frames].iter_mut().zip(&source[..frames])
                        {
                            *sample = table.sample(*phase);
                            *phase += modulation.value(*value, maximum);
                            if *phase >= 1.0 {
                                *phase -= 1.0;
                            }
                        }
                    } else {
                        for (sample, value) in
                            destination[..frames].iter_mut().zip(&source[..frames])
                        {
                            *sample = (*phase * std::f64::consts::TAU).sin() as f32;
                            *phase = (*phase + modulation.value(*value, maximum)).fract();
                        }
                    }
                }
                Kernel::ModulatedFixedSine { phase, modulation } => {
                    let maximum = (20_000.0 / self.sample_rate).min(0.5_f64.next_down());
                    let source = &mut self.modulation_scratch[..frames];
                    modulation.mix(source, &self.buffers, &self.slots);
                    let destination = &mut self.buffers[slot][..frames];
                    let table = self.sine_table.as_ref().expect("fixed sine table");
                    for (sample, value) in destination[..frames].iter_mut().zip(&source[..frames]) {
                        *sample = table.sample_fixed(*phase);
                        *phase = phase.wrapping_add(fixed_step(modulation.value(*value, maximum)));
                    }
                }
                Kernel::Gain { input, gain } => match input {
                    Some(source) => {
                        let source_slot = self.slots[*source];
                        let [destination, source] = self
                            .buffers
                            .get_disjoint_mut([slot, source_slot])
                            .expect("prepared gain buffers must be distinct");
                        for (sample, value) in
                            destination[..frames].iter_mut().zip(&source[..frames])
                        {
                            *sample = value * *gain;
                        }
                    }
                    None => self.buffers[slot][..frames].fill(0.0),
                },
                Kernel::ModulatedGain {
                    input,
                    modulation,
                    depth_scale,
                } => match input {
                    Some(source) => {
                        let control = &mut self.modulation_scratch[..frames];
                        modulation.mix(control, &self.buffers, &self.slots);
                        let audio_slot = self.slots[*source];
                        if let Some(scale) = depth_scale {
                            let scale_slot = self.slots[*scale];
                            // Audio and scale have different types but may share
                            // a producer in future graphs. Read before writing.
                            for (i, signal) in control.iter().enumerate() {
                                let factor = self.buffers[scale_slot][i];
                                let factor = if factor.is_finite() {
                                    f64::from(factor).clamp(0.0, 1.0)
                                } else {
                                    0.0
                                };
                                let gain = modulation.value(*signal * factor, 4.0) as f32;
                                let audio = self.buffers[audio_slot][i];
                                self.buffers[slot][i] = audio * gain;
                            }
                        } else {
                            let [destination, audio] = self
                                .buffers
                                .get_disjoint_mut([slot, audio_slot])
                                .expect("prepared gain buffers must be distinct");
                            modulated_gain(
                                &mut destination[..frames],
                                &audio[..frames],
                                control,
                                modulation,
                            );
                        }
                    }
                    None => self.buffers[slot][..frames].fill(0.0),
                },
                Kernel::Lfo(lfo) => lfo.render(&mut self.buffers[slot][..frames]),
                Kernel::ModulatedLfo { lfo, modulation } => {
                    let control = &mut self.modulation_scratch[..frames];
                    modulation.mix(control, &self.buffers, &self.slots);
                    lfo.render_modulated(
                        &mut self.buffers[slot][..frames],
                        control,
                        modulation,
                        self.sample_rate,
                    );
                }
                Kernel::ControlValue(modulation) => {
                    let control = &mut self.modulation_scratch[..frames];
                    modulation.mix(control, &self.buffers, &self.slots);
                    for (sample, value) in self.buffers[slot][..frames].iter_mut().zip(control) {
                        *sample = modulation.value(*value, 1.0) as f32;
                    }
                }
                #[cfg(feature = "faust-instruments")]
                Kernel::Marimba(model) => model.render(&mut self.buffers[slot][..frames]),
                Kernel::Output { input } => {
                    if let Some(source) = input {
                        for (sample, value) in output
                            .iter_mut()
                            .zip(&self.buffers[self.slots[*source]][..frames])
                        {
                            *sample += value;
                        }
                    }
                }
            }
        }
        Ok(())
    }

    /// Number of allocated scratch sample blocks (excludes caller output,
    /// oscillator table and instrument-owned state).
    pub fn scratch_buffer_count(&self) -> usize {
        self.buffers.len()
    }

    /// Number of isolated three-node chains executed in a single loop.
    pub fn fused_chain_count(&self) -> usize {
        self.steps
            .iter()
            .filter(|step| matches!(step, RenderStep::SineGainOutput(_)))
            .count()
    }

    /// Count of reachable prepared kernels, including output sinks.
    pub fn kernel_count(&self) -> usize {
        self.kernels.len()
    }
}

/// Apply the same bounded modulation calculation used by oscillators.
/// All slices have the prepared block length. Control is the independently
/// mixed modulation scratch. No allocation or state change.
fn modulated_gain(
    destination: &mut [f32],
    audio: &[f32],
    control: &[f64],
    modulation: &ParameterModulation,
) {
    for ((sample, value), signal) in destination.iter_mut().zip(audio).zip(control) {
        *sample = *value * modulation.value(*signal, 4.0) as f32;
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
    fn default_engine_uses_measured_optimizations() {
        let mut engine = Engine::prepare(&patch(), 48000.0, 128).unwrap();
        assert_eq!(engine.kernel_count(), 3);
        assert_eq!(engine.fused_chain_count(), 1);
        assert_eq!(engine.scratch_buffer_count(), 0);
        let mut explicit = Engine::prepare_with_storage(
            &patch(),
            48000.0,
            128,
            SineAlgorithm::FixedPointTable,
            ExecutionMode::FusedChains,
            BufferMode::Reuse,
        )
        .unwrap();
        let mut a = [0.0; 128];
        let mut b = [0.0; 128];
        for _ in 0..20 {
            engine.render(&mut a).unwrap();
            explicit.render(&mut b).unwrap();
            assert_eq!(a, b);
        }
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
    fn parameter_updates_preserve_phase_and_reject_invalid_values() {
        let mut engine = Engine::prepare(&patch(), 48000.0, 4).unwrap();
        let frequency = engine.parameter_target("osc", "frequency").unwrap();
        let gain = engine.parameter_target("gain", "gain").unwrap();
        assert!(engine.parameter_target("unused", "frequency").is_none());
        assert!(engine.parameter_target("osc", "gain").is_none());
        let mut first = [0.0; 1];
        engine.render(&mut first).unwrap();
        engine.set_parameter(frequency, 6000.0).unwrap();
        engine.set_parameter(gain, 0.25).unwrap();
        assert_eq!(
            engine.set_parameter(gain, f64::NAN),
            Err(ParameterError::OutOfRange)
        );
        let mut next = [0.0; 2];
        engine.render(&mut next).unwrap();
        assert!((next[0] - 0.25).abs() < 1e-6);
        assert!((next[1] - 0.25 * std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        assert_eq!(engine.kernel_count(), 3);
    }

    #[test]
    fn table_matches_direct_across_blocks_and_frequency_changes() {
        for rate in [44100.0, 48000.0] {
            let mut direct =
                Engine::prepare_with_sine(&patch(), rate, 257, SineAlgorithm::Direct).unwrap();
            let mut table =
                Engine::prepare_with_sine(&patch(), rate, 257, SineAlgorithm::InterpolatedTable)
                    .unwrap();
            let a = direct.parameter_target("osc", "frequency").unwrap();
            let b = table.parameter_target("osc", "frequency").unwrap();
            for frequency in [0.0, 1.0, 440.0, 880.0, 12000.0, 20000.0, 123.456] {
                direct.set_parameter(a, frequency).unwrap();
                table.set_parameter(b, frequency).unwrap();
                for size in [1, 128, 257, 17, 256].into_iter().cycle().take(100) {
                    let mut x = [0.0; 257];
                    let mut y = [0.0; 257];
                    direct.render(&mut x[..size]).unwrap();
                    table.render(&mut y[..size]).unwrap();
                    for (left, right) in x[..size].iter().zip(&y[..size]) {
                        assert!((left - right).abs() < 1e-6);
                    }
                }
            }
        }
    }

    #[test]
    fn fixed_phase_matches_float_table_over_frequency_changes() {
        for rate in [44100.0, 48000.0, 96000.0] {
            let mut reference =
                Engine::prepare_with_sine(&patch(), rate, 257, SineAlgorithm::InterpolatedTable)
                    .unwrap();
            let mut fixed =
                Engine::prepare_with_sine(&patch(), rate, 257, SineAlgorithm::FixedPointTable)
                    .unwrap();
            let a = reference.parameter_target("osc", "frequency").unwrap();
            let b = fixed.parameter_target("osc", "frequency").unwrap();
            for frequency in [0.0, 0.001, 440.0, 880.0, 12000.0, 20000.0, 123.456] {
                reference.set_parameter(a, frequency).unwrap();
                fixed.set_parameter(b, frequency).unwrap();
                for size in [1, 128, 257, 17, 256].into_iter().cycle().take(500) {
                    let mut x = [0.0; 257];
                    let mut y = [0.0; 257];
                    reference.render(&mut x[..size]).unwrap();
                    fixed.render(&mut y[..size]).unwrap();
                    for (left, right) in x[..size].iter().zip(&y[..size]) {
                        assert!((left - right).abs() < 1e-6);
                    }
                }
            }
        }
        let table = SineTable::new();
        assert_eq!(table.sample_fixed(0), 0.0);
        assert!(table.sample_fixed(u64::MAX).abs() < 1e-6);
    }

    #[test]
    fn fusion_preserves_samples_controls_and_fanout() {
        let original = patch();
        let mut shared = original.clone();
        let mut extra = shared.nodes.iter().find(|n| n.id == "out").unwrap().clone();
        extra.id = "out2".into();
        shared.nodes.push(extra);
        let mut edge = shared.connections[1].clone();
        edge.to.node = "out2".into();
        shared.connections.push(edge);
        for (document, count) in [(&original, 1), (&shared, 0)] {
            for algorithm in [
                SineAlgorithm::Direct,
                SineAlgorithm::InterpolatedTable,
                SineAlgorithm::FixedPointTable,
            ] {
                let mut baseline =
                    Engine::prepare_with_sine(document, 48000.0, 257, algorithm).unwrap();
                let mut fused = Engine::prepare_with_options(
                    document,
                    48000.0,
                    257,
                    algorithm,
                    ExecutionMode::FusedChains,
                )
                .unwrap();
                assert_eq!(fused.fused_chain_count(), count);
                assert_eq!(fused.kernel_count(), baseline.kernel_count());
                let a = baseline.parameter_target("osc", "frequency").unwrap();
                let b = fused.parameter_target("osc", "frequency").unwrap();
                let ga = baseline.parameter_target("gain", "gain").unwrap();
                let gb = fused.parameter_target("gain", "gain").unwrap();
                for (i, size) in [0, 17, 128, 257, 3]
                    .into_iter()
                    .cycle()
                    .take(50)
                    .enumerate()
                {
                    let frequency = 110.0 + i as f64 * 333.0;
                    let gain = i as f64 / 20.0;
                    baseline.set_parameter(a, frequency).unwrap();
                    fused.set_parameter(b, frequency).unwrap();
                    baseline.set_parameter(ga, gain).unwrap();
                    fused.set_parameter(gb, gain).unwrap();
                    let mut x = [0.0; 257];
                    let mut y = [0.0; 257];
                    baseline.render(&mut x[..size]).unwrap();
                    fused.render(&mut y[..size]).unwrap();
                    assert_eq!(x, y);
                }
            }
        }
    }

    #[test]
    fn scratch_reuse_preserves_shared_signals_and_independent_chains() {
        let mut document = patch();
        // Insert an independent chain between the two consumers of gain.
        let mut independent = patch();
        for node in &mut independent.nodes {
            node.id.push('b');
        }
        for edge in &mut independent.connections {
            edge.from.node.push('b');
            edge.to.node.push('b');
        }
        document.nodes.extend(independent.nodes);
        document.connections.extend(independent.connections);
        let mut extra = document.nodes[0].clone();
        extra.id = "out2".into();
        document.nodes.push(extra);
        let mut edge = document.connections[1].clone();
        edge.to.node = "out2".into();
        document.connections.push(edge);

        for (mode, expected_slots) in [
            (ExecutionMode::Separate, 3),
            (ExecutionMode::FusedChains, 2),
        ] {
            let mut reference = Engine::prepare_with_options(
                &document,
                48000.0,
                257,
                SineAlgorithm::FixedPointTable,
                mode,
            )
            .unwrap();
            let mut reused = Engine::prepare_with_storage(
                &document,
                48000.0,
                257,
                SineAlgorithm::FixedPointTable,
                mode,
                BufferMode::Reuse,
            )
            .unwrap();
            assert_eq!(reference.scratch_buffer_count(), 7);
            assert_eq!(reused.scratch_buffer_count(), expected_slots);
            assert_eq!(reference.kernel_count(), reused.kernel_count());
            let a = reference.parameter_target("osc", "frequency").unwrap();
            let b = reused.parameter_target("osc", "frequency").unwrap();
            for (i, size) in [0, 17, 128, 257, 3]
                .into_iter()
                .cycle()
                .take(50)
                .enumerate()
            {
                let frequency = 110.0 + i as f64 * 333.0;
                reference.set_parameter(a, frequency).unwrap();
                reused.set_parameter(b, frequency).unwrap();
                let mut x = [0.0; 257];
                let mut y = [0.0; 257];
                reference.render(&mut x[..size]).unwrap();
                reused.render(&mut y[..size]).unwrap();
                assert_eq!(x, y);
            }
        }
        let fused = Engine::prepare_with_storage(
            &patch(),
            48000.0,
            128,
            SineAlgorithm::FixedPointTable,
            ExecutionMode::FusedChains,
            BufferMode::Reuse,
        )
        .unwrap();
        assert_eq!(fused.scratch_buffer_count(), 0);
    }

    #[test]
    fn frequency_modulation_preserves_phase_and_buffer_lifetimes() {
        let document: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"mod","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"carrier","kind":"oscillator","parameters":{"frequency":6000,"frequency_depth":6000}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"mod","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"}},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        for algorithm in [
            SineAlgorithm::Direct,
            SineAlgorithm::InterpolatedTable,
            SineAlgorithm::FixedPointTable,
        ] {
            let mut reference =
                Engine::prepare_with_sine(&document, 48000.0, 8, algorithm).unwrap();
            let mut reused = Engine::prepare_with_storage(
                &document,
                48000.0,
                8,
                algorithm,
                ExecutionMode::FusedChains,
                BufferMode::Reuse,
            )
            .unwrap();
            assert_eq!(reused.kernel_count(), 3);
            assert_eq!(reused.fused_chain_count(), 0);
            assert_eq!(reused.scratch_buffer_count(), 2);
            let mut whole = [0.0; 8];
            let mut split = [0.0; 8];
            reference.render(&mut whole).unwrap();
            reused.render(&mut split[..3]).unwrap();
            reused.render(&mut split[3..]).unwrap();
            assert_eq!(whole, split);
            let expected = [
                0.0,
                std::f32::consts::FRAC_1_SQRT_2,
                std::f32::consts::FRAC_1_SQRT_2,
                0.0,
                0.0,
                -std::f32::consts::FRAC_1_SQRT_2,
                -std::f32::consts::FRAC_1_SQRT_2,
                0.0,
            ];
            for (actual, expected) in whole.into_iter().zip(expected) {
                assert!((actual - expected).abs() < 1e-6);
            }
            let depth = reused
                .parameter_target("carrier", "frequency_depth")
                .unwrap();
            reused.set_parameter(depth, 0.0).unwrap();
            let mut next = [0.0; 2];
            reused.render(&mut next).unwrap();
            assert!(next[0].abs() < 1e-6);
            assert!((next[1] - std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-6);
        }
    }

    #[test]
    fn gain_modulation_reads_distinct_or_shared_inputs_without_aliasing() {
        let document: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"audio","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"mod","kind":"oscillator","parameters":{"frequency":6000}},
                    {"id":"gain","kind":"gain","parameters":{"gain":0.5,"gain_depth":0.5}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"audio","port":"audio_out"},"to":{"node":"gain","port":"audio_in"}},
                    {"from":{"node":"mod","port":"audio_out"},"to":{"node":"gain","port":"gain_in"}},
                    {"from":{"node":"gain","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        for shared in [false, true] {
            let mut patch = document.clone();
            if shared {
                patch.connections[1].from.node = "audio".into();
            }
            let mut reference = Engine::prepare_with_options(
                &patch,
                48000.0,
                8,
                SineAlgorithm::FixedPointTable,
                ExecutionMode::Separate,
            )
            .unwrap();
            let mut reused = Engine::prepare(&patch, 48000.0, 8).unwrap();
            assert_eq!(reused.kernel_count(), if shared { 3 } else { 4 });
            assert_eq!(reused.scratch_buffer_count(), if shared { 2 } else { 3 });
            assert_eq!(reused.fused_chain_count(), 0);
            let mut whole = [0.0; 8];
            let mut split = [0.0; 8];
            reference.render(&mut whole).unwrap();
            reused.render(&mut split[..3]).unwrap();
            reused.render(&mut split[3..]).unwrap();
            assert_eq!(whole, split);
            for (i, sample) in whole.into_iter().enumerate() {
                let audio = [0.0, 1.0, 0.0, -1.0][i % 4];
                let control = if shared {
                    audio
                } else {
                    (i as f64 * std::f64::consts::TAU / 8.0).sin()
                };
                let expected = audio * (0.5 + 0.5 * control);
                assert!((f64::from(sample) - expected).abs() < 1e-6);
            }
            let depth = reused.parameter_target("gain", "gain_depth").unwrap();
            reused.set_parameter(depth, 0.0).unwrap();
            // Compare against the actual unmodulated kernel, not idealized
            // mathematical zeros: sine tables retain floating-point error.
            patch.connections.remove(1);
            let mut unmodulated = Engine::prepare(&patch, 48000.0, 8).unwrap();
            unmodulated.render(&mut whole).unwrap();
            let mut next = [0.0; 4];
            let mut expected = [0.0; 4];
            reused.render(&mut next).unwrap();
            unmodulated.render(&mut expected).unwrap();
            assert_eq!(next, expected);
        }
        let mut no_audio = document;
        no_audio.connections.remove(0);
        let mut engine = Engine::prepare(&no_audio, 48000.0, 8).unwrap();
        let mut silent = [1.0; 8];
        engine.render(&mut silent).unwrap();
        assert_eq!(silent, [0.0; 8]);
    }

    #[test]
    fn weighted_sources_sum_and_live_amount_edits_preserve_phase() {
        let mut patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"a","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"b","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"carrier","kind":"oscillator","parameters":{"frequency":6000,"frequency_depth":6000}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"a","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"},"amount":0.5},
                    {"from":{"node":"b","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"},"amount":0.5},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let mut engine = Engine::prepare(&patch, 48000.0, 8).unwrap();
        let edge = &patch.connections[1];
        let target = engine.modulation_target(&edge.from, &edge.to).unwrap();
        assert_eq!(engine.kernel_count(), 4);
        assert_eq!(engine.scratch_buffer_count(), 3);
        patch.connections[0].amount = 1.0;
        patch.connections.remove(1);
        let mut reference = Engine::prepare(&patch, 48000.0, 8).unwrap();
        let mut actual = [0.0; 8];
        let mut expected = [0.0; 8];
        engine.render(&mut actual).unwrap();
        reference.render(&mut expected).unwrap();
        assert_eq!(actual, expected);
        engine.set_modulation_amount(target, -0.5).unwrap();
        assert_eq!(
            engine.set_modulation_amount(target, f64::NAN),
            Err(ParameterError::OutOfRange)
        );
        reference
            .set_parameter(
                reference
                    .parameter_target("carrier", "frequency_depth")
                    .unwrap(),
                0.0,
            )
            .unwrap();
        engine.render(&mut actual[..3]).unwrap();
        engine.render(&mut actual[3..]).unwrap();
        reference.render(&mut expected).unwrap();
        assert_eq!(actual, expected);
    }

    #[test]
    fn control_sine_interpolates_and_keeps_an_independent_sample_clock() {
        let mut whole = ControlSine::new(20.0 / 48000.0);
        let mut split = ControlSine::new(20.0 / 48000.0);
        let mut a = [0.0; 257];
        let mut b = [0.0; 257];
        whole.render(&mut a);
        for block in b.chunks_mut(13) {
            split.render(block);
        }
        assert_eq!(a, b);
        for (frame, sample) in a.into_iter().enumerate() {
            let ideal = (frame as f64 * 20.0 / 48000.0 * std::f64::consts::TAU).sin();
            assert!((f64::from(sample) - ideal).abs() < 0.0009);
        }
        let phase = split.phase;
        let value = split.value as f32;
        split.set_frequency(3.0 / 48000.0);
        assert_eq!(split.phase, phase);
        split.render(&mut b[..1]);
        assert_eq!(b[0], value);
        whole.set_frequency(3.0 / 48000.0);
        whole.render(&mut a[..1]);
        assert_eq!(a[0], b[0]);
        whole.render(&mut a);
        for block in b.chunks_mut(7) {
            split.render(block);
        }
        assert_eq!(a, b);
    }

    #[test]
    fn control_sources_mix_with_audio_modulation_but_cannot_feed_audio_ports() {
        let mut patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"lfo","kind":"lfo","parameters":{"frequency":5}},
                    {"id":"mod","kind":"oscillator","parameters":{"frequency":110}},
                    {"id":"carrier","kind":"oscillator"},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"lfo","port":"control_out"},"to":{"node":"carrier","port":"frequency_in"},"amount":0.5},
                    {"from":{"node":"mod","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"}},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let mut engine = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut reference = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let edge = &patch.connections[0];
        let target = engine.modulation_target(&edge.from, &edge.to).unwrap();
        let mut invalid = edge.from.clone();
        invalid.port = "audio_out".into();
        assert!(engine.modulation_target(&invalid, &edge.to).is_none());
        let mut a = [0.0; 257];
        let mut b = [0.0; 257];
        engine.render(&mut a).unwrap();
        for block in b.chunks_mut(17) {
            reference.render(block).unwrap();
        }
        assert_eq!(a, b);
        engine.set_modulation_amount(target, 0.0).unwrap();
        let frequency = engine.parameter_target("lfo", "frequency").unwrap();
        engine.set_parameter(frequency, 20.0).unwrap();
        engine.render(&mut a).unwrap();
        assert!(a.iter().all(|sample| sample.is_finite()));
        patch.connections[2].from = patch.connections[0].from.clone();
        assert_eq!(
            patch.validate().unwrap_err().code,
            crate::graph::ErrorCode::SignalMismatch
        );
    }

    #[test]
    fn normalized_control_fans_out_to_rate_and_depth() {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"source","kind":"lfo","parameters":{"frequency":5}},
                    {"id":"value","kind":"control_value","parameters":{"value":0.5}},
                    {"id":"lfo","kind":"lfo","parameters":{"frequency":1,"frequency_depth":11}},
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":12000}},
                    {"id":"gain","kind":"gain","parameters":{"gain":0.5,"gain_depth":0.45}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"source","port":"control_out"},"to":{"node":"value","port":"value_in"},"amount":0.5},
                    {"from":{"node":"value","port":"control_out"},"to":{"node":"lfo","port":"frequency_in"}},
                    {"from":{"node":"value","port":"control_out"},"to":{"node":"gain","port":"depth_scale_in"}},
                    {"from":{"node":"lfo","port":"control_out"},"to":{"node":"gain","port":"gain_in"}},
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"gain","port":"audio_in"}},
                    {"from":{"node":"gain","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let mut a = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut b = Engine::prepare(&patch, 48000.0, 257).unwrap();
        let mut whole = [0.0; 257];
        let mut split = [0.0; 257];
        for i in 0..40 {
            if i == 10 {
                for engine in [&mut a, &mut b] {
                    let target = engine.parameter_target("value", "value").unwrap();
                    engine.set_parameter(target, 0.7).unwrap();
                    let edge = &patch.connections[0];
                    let target = engine.modulation_target(&edge.from, &edge.to).unwrap();
                    engine.set_modulation_amount(target, -0.8).unwrap();
                }
            }
            a.render(&mut whole).unwrap();
            for block in split.chunks_mut(13) {
                b.render(block).unwrap();
            }
            assert_eq!(whole, split);
            assert!(whole.iter().all(|sample| sample.is_finite()));
        }
        let mut static_patch = patch.clone();
        static_patch.connections.remove(0);
        let mut reference_patch = static_patch.clone();
        reference_patch
            .connections
            .retain(|edge| edge.from.node != "value");
        reference_patch.nodes[2]
            .parameters
            .insert("frequency".into(), 6.5);
        reference_patch.nodes[4]
            .parameters
            .insert("gain_depth".into(), 0.225);
        let mut routed = Engine::prepare(&static_patch, 48000.0, 257).unwrap();
        let mut reference = Engine::prepare(&reference_patch, 48000.0, 257).unwrap();
        routed.render(&mut whole).unwrap();
        reference.render(&mut split).unwrap();
        assert_eq!(whole, split);
    }

    #[test]
    fn empty_patch_renders_silence() {
        let mut engine = Engine::prepare(&Patch::default(), 48000.0, 4).unwrap();
        let mut output = [1.0; 4];
        engine.render(&mut output).unwrap();
        assert_eq!(output, [0.0; 4]);
    }
}
