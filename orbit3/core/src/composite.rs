//! Registered composite definitions and application-thread expansion.
//! A document instance retains its public identity; private nodes exist only
//! in a prepared graph. The audio callback never sees a composite kernel.
use crate::graph::{Connection, Endpoint, Node, NodeKind, ParameterSpec, Patch, ValidationError};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};

/// One public member maps directly to one primitive component member.
/// Direct aliases preserve units and ranges.
struct Binding {
    name: &'static str,
    component: usize,
    member: &'static str,
}

/// Affine transform shared by expansion and live/scheduled updates.
/// Registered mappings must stay within the primitive catalog range.
#[derive(Clone, Copy)]
pub(crate) struct MacroMember {
    pub(crate) component: usize,
    pub(crate) parameter: &'static str,
    scale: f64,
    offset: f64,
}

impl MacroMember {
    pub(crate) fn value(self, input: f64) -> f64 {
        self.offset + self.scale * input
    }
}

pub(crate) struct MacroDefinition {
    name: &'static str,
    pub(crate) members: &'static [MacroMember],
}

#[derive(Clone, Copy)]
struct Wire {
    from: usize,
    output: &'static str,
    to: usize,
    input: &'static str,
    amount: f64,
}

/// Fixed primitive parameter owned by a registered definition, not exposed
/// for document or runtime edits.
struct InitialParameter {
    component: usize,
    member: &'static str,
    value: f64,
}

struct Definition {
    components: &'static [NodeKind],
    wires: &'static [Wire],
    inputs: &'static [Binding],
    outputs: &'static [Binding],
    parameters: &'static [Binding],
    macros: &'static [MacroDefinition],
    initial: &'static [InitialParameter],
}

const TREMOLO: Definition = Definition {
    components: &[NodeKind::Lfo, NodeKind::Gain],
    wires: &[Wire {
        from: 0,
        output: "control_out",
        to: 1,
        input: "gain_in",
        amount: 1.0,
    }],
    inputs: &[Binding {
        name: "audio_in",
        component: 1,
        member: "audio_in",
    }],
    outputs: &[Binding {
        name: "audio_out",
        component: 1,
        member: "audio_out",
    }],
    parameters: &[
        Binding {
            name: "rate",
            component: 0,
            member: "frequency",
        },
        Binding {
            name: "level",
            component: 1,
            member: "gain",
        },
        Binding {
            name: "depth",
            component: 1,
            member: "gain_depth",
        },
    ],
    macros: &[],
    initial: &[],
};

const PULSE_RATE_OFFSET: f64 = 1.0;
const PULSE_RATE_SCALE: f64 = 11.0;
const PULSE_DEPTH_SCALE: f64 = 0.45;

const PULSE: Definition = Definition {
    components: TREMOLO.components,
    wires: TREMOLO.wires,
    inputs: TREMOLO.inputs,
    outputs: TREMOLO.outputs,
    parameters: &[Binding {
        name: "level",
        component: 1,
        member: "gain",
    }],
    macros: &[MacroDefinition {
        name: "intensity",
        members: &[
            MacroMember {
                component: 0,
                parameter: "frequency",
                scale: PULSE_RATE_SCALE,
                offset: PULSE_RATE_OFFSET,
            },
            MacroMember {
                component: 1,
                parameter: "gain_depth",
                scale: PULSE_DEPTH_SCALE,
                offset: 0.0,
            },
        ],
    }],
    initial: &[],
};

// A connected macro uses a single normalized control signal, not repeated
// parameter commands. The affine mapping constants are shared with PULSE.
const MODULATED_PULSE: Definition = Definition {
    components: &[NodeKind::Lfo, NodeKind::Gain, NodeKind::ControlValue],
    wires: &[
        TREMOLO.wires[0],
        Wire {
            from: 2,
            output: "control_out",
            to: 0,
            input: "frequency_in",
            amount: 1.0,
        },
        Wire {
            from: 2,
            output: "control_out",
            to: 1,
            input: "depth_scale_in",
            amount: 1.0,
        },
    ],
    inputs: &[
        Binding {
            name: "audio_in",
            component: 1,
            member: "audio_in",
        },
        Binding {
            name: "intensity_in",
            component: 2,
            member: "value_in",
        },
    ],
    outputs: TREMOLO.outputs,
    parameters: &[
        Binding {
            name: "level",
            component: 1,
            member: "gain",
        },
        Binding {
            name: "intensity",
            component: 2,
            member: "value",
        },
    ],
    macros: &[],
    initial: &[
        InitialParameter {
            component: 0,
            member: "frequency",
            value: PULSE_RATE_OFFSET,
        },
        InitialParameter {
            component: 0,
            member: "frequency_depth",
            value: PULSE_RATE_SCALE,
        },
        InitialParameter {
            component: 1,
            member: "gain_depth",
            value: PULSE_DEPTH_SCALE,
        },
    ],
};

// Pitch controls the carrier, its deviation and the 2:1 modulator together.
// Brightness attenuates the modulating signal; note gain is independent.
const FM_VOICE: Definition = Definition {
    components: &[
        NodeKind::Oscillator,
        NodeKind::Gain,
        NodeKind::Oscillator,
        NodeKind::Gain,
    ],
    wires: &[
        Wire {
            from: 0,
            output: "audio_out",
            to: 1,
            input: "audio_in",
            amount: 1.0,
        },
        Wire {
            from: 1,
            output: "audio_out",
            to: 2,
            input: "frequency_in",
            amount: 1.0,
        },
        Wire {
            from: 2,
            output: "audio_out",
            to: 3,
            input: "audio_in",
            amount: 1.0,
        },
    ],
    inputs: &[],
    outputs: &[Binding {
        name: "audio_out",
        component: 3,
        member: "audio_out",
    }],
    parameters: &[
        Binding {
            name: "brightness",
            component: 1,
            member: "gain",
        },
        Binding {
            name: "gain",
            component: 3,
            member: "gain",
        },
    ],
    macros: &[MacroDefinition {
        name: "frequency",
        members: &[
            MacroMember {
                component: 0,
                parameter: "frequency",
                scale: 2.0,
                offset: 0.0,
            },
            MacroMember {
                component: 2,
                parameter: "frequency",
                scale: 1.0,
                offset: 0.0,
            },
            MacroMember {
                component: 2,
                parameter: "frequency_depth",
                scale: 1.0,
                offset: 0.0,
            },
        ],
    }],
    initial: &[],
};

fn definition(kind: NodeKind) -> Option<&'static Definition> {
    match kind {
        NodeKind::Tremolo => Some(&TREMOLO),
        NodeKind::Pulse => Some(&PULSE),
        NodeKind::FmVoice => Some(&FM_VOICE),
        _ => None,
    }
}

struct Instance {
    kind: NodeKind,
    definition: &'static Definition,
    ids: Vec<String>,
}

/// Resolves public document members on the application thread only. Hidden
/// component IDs are not accepted as external parameter or endpoint targets.
#[derive(Default)]
pub(crate) struct Bindings {
    instances: BTreeMap<String, Instance>,
    private_ids: BTreeSet<String>,
}

#[derive(Clone, Copy)]
pub(crate) enum Member {
    Input,
    Output,
    Parameter,
}

impl Bindings {
    /// Enumerate macro descriptors and their private component IDs for preparation.
    pub(crate) fn macros(
        &self,
    ) -> impl Iterator<
        Item = (
            &str,
            &'static ParameterSpec,
            &'static MacroDefinition,
            &[String],
        ),
    > {
        self.instances.iter().flat_map(|(id, instance)| {
            instance.definition.macros.iter().map(move |definition| {
                let spec = instance
                    .kind
                    .spec()
                    .parameters
                    .iter()
                    .find(|parameter| parameter.id == definition.name)
                    .expect("registered macro parameter");
                (id.as_str(), spec, definition, instance.ids.as_slice())
            })
        })
    }

    pub(crate) fn resolve<'a>(
        &'a self,
        node: &'a str,
        member: &'a str,
        kind: Member,
    ) -> Option<(&'a str, &'a str)> {
        if self.private_ids.contains(node) {
            return None;
        }
        let Some(instance) = self.instances.get(node) else {
            return Some((node, member));
        };
        let bindings = match kind {
            Member::Input => instance.definition.inputs,
            Member::Output => instance.definition.outputs,
            Member::Parameter => instance.definition.parameters,
        };
        let binding = bindings.iter().find(|binding| binding.name == member)?;
        Some((&instance.ids[binding.component], binding.member))
    }
}

/// Validate the document, then flatten registered primitive-only definitions.
/// Borrow a primitive-only patch without copying it. Component IDs cannot
/// collide with any document ID or other instance. Preserve public edge order
/// and amounts. Both the source document and the result are validated; no
/// mutation, recursive expansion or audio-thread work.
pub(crate) fn expand(patch: &Patch) -> Result<(Cow<'_, Patch>, Bindings), ValidationError> {
    patch.validate()?;
    let mut bindings = Bindings::default();
    if !patch
        .nodes
        .iter()
        .any(|node| definition(node.kind).is_some())
    {
        return Ok((Cow::Borrowed(patch), bindings));
    }
    let mut reserved: BTreeSet<String> = patch.nodes.iter().map(|node| node.id.clone()).collect();
    let connected_inputs: BTreeSet<_> = patch
        .connections
        .iter()
        .map(|edge| (edge.to.node.as_str(), edge.to.port.as_str()))
        .collect();
    let mut flat = Patch::default();
    for node in &patch.nodes {
        let Some(spec) = definition(node.kind) else {
            flat.nodes.push(node.clone());
            continue;
        };
        let spec = if node.kind == NodeKind::Pulse
            && connected_inputs.contains(&(node.id.as_str(), "intensity_in"))
        {
            &MODULATED_PULSE
        } else {
            spec
        };
        let mut ids = Vec::with_capacity(spec.components.len());
        let start = flat.nodes.len();
        for (index, &kind) in spec.components.iter().enumerate() {
            assert!(
                definition(kind).is_none(),
                "registered components must be primitive"
            );
            let mut suffix = 0;
            let id = loop {
                let candidate = format!("{}::{}::{}", node.id, index, suffix);
                if reserved.insert(candidate.clone()) {
                    break candidate;
                }
                suffix += 1;
            };
            bindings.private_ids.insert(id.clone());
            ids.push(id.clone());
            flat.nodes.push(Node {
                id,
                kind,
                parameters: BTreeMap::new(),
            });
        }
        for binding in spec.parameters {
            let public = node
                .kind
                .spec()
                .parameters
                .iter()
                .find(|parameter| parameter.id == binding.name)
                .expect("registered public parameter");
            let value = node
                .parameters
                .get(binding.name)
                .copied()
                .unwrap_or(public.default);
            flat.nodes[start + binding.component]
                .parameters
                .insert(binding.member.into(), value);
        }
        // Each primitive parameter has one public owner: direct alias or
        // macro. Reject conflicting registered mappings before inserting values.
        let mut owners = BTreeSet::new();
        for binding in spec.parameters {
            assert!(owners.insert((binding.component, binding.member)));
        }
        for initial in spec.initial {
            assert!(owners.insert((initial.component, initial.member)));
            flat.nodes[start + initial.component]
                .parameters
                .insert(initial.member.into(), initial.value);
        }
        for definition in spec.macros {
            let public = node
                .kind
                .spec()
                .parameters
                .iter()
                .find(|parameter| parameter.id == definition.name)
                .expect("registered macro parameter");
            let value = node
                .parameters
                .get(definition.name)
                .copied()
                .unwrap_or(public.default);
            assert!(!definition.members.is_empty());
            for member in definition.members {
                assert!(owners.insert((member.component, member.parameter)));
                let target = &mut flat.nodes[start + member.component];
                let primitive = target
                    .kind
                    .spec()
                    .parameters
                    .iter()
                    .find(|parameter| parameter.id == member.parameter)
                    .expect("registered primitive parameter");
                for endpoint in [public.min, public.max] {
                    let mapped = member.value(endpoint);
                    assert!((primitive.min..=primitive.max).contains(&mapped));
                }
                target
                    .parameters
                    .insert(member.parameter.into(), member.value(value));
            }
        }
        for wire in spec.wires {
            flat.connections.push(Connection {
                from: Endpoint {
                    node: ids[wire.from].clone(),
                    port: wire.output.into(),
                },
                to: Endpoint {
                    node: ids[wire.to].clone(),
                    port: wire.input.into(),
                },
                amount: wire.amount,
            });
        }
        bindings.instances.insert(
            node.id.clone(),
            Instance {
                kind: node.kind,
                definition: spec,
                ids,
            },
        );
    }
    for edge in &patch.connections {
        let (from, output) = bindings
            .resolve(&edge.from.node, &edge.from.port, Member::Output)
            .expect("validated registered output binding");
        let (to, input) = bindings
            .resolve(&edge.to.node, &edge.to.port, Member::Input)
            .expect("validated registered input binding");
        flat.connections.push(Connection {
            from: Endpoint {
                node: from.into(),
                port: output.into(),
            },
            to: Endpoint {
                node: to.into(),
                port: input.into(),
            },
            amount: edge.amount,
        });
    }
    flat.validate()?;
    Ok((Cow::Owned(flat), bindings))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dsp::Engine;

    #[test]
    fn registered_composite_matches_primitive_graph_and_hides_components() {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator"},
                    {"id":"effect","kind":"tremolo","parameters":{"rate":7,"level":0.4,"depth":0.3}},
                    {"id":"effect::0::0","kind":"gain"},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"effect","port":"audio_in"}},
                    {"from":{"node":"effect","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let (flat, bindings) = expand(&patch).unwrap();
        assert_eq!(flat.nodes.len(), 5);
        let (lfo, _) = bindings
            .resolve("effect", "rate", Member::Parameter)
            .unwrap();
        assert_ne!(lfo, "effect::0::0");
        let (gain, _) = bindings
            .resolve("effect", "level", Member::Parameter)
            .unwrap();
        let mut composite = Engine::prepare(&patch, 48000.0, 128).unwrap();
        let mut reference = Engine::prepare(&flat, 48000.0, 128).unwrap();
        assert!(composite.parameter_target(lfo, "frequency").is_none());
        assert!(composite.parameter_target(gain, "gain").is_none());
        assert!(composite.parameter_target("effect", "frequency").is_none());
        let mut a = [0.0; 128];
        let mut b = [0.0; 128];
        for i in 0..20 {
            let value = 0.1 + f64::from(i) * 0.02;
            for (engine, node, parameter) in [
                (&mut composite, "effect", "depth"),
                (&mut reference, gain, "gain_depth"),
            ] {
                let target = engine.parameter_target(node, parameter).unwrap();
                engine.set_parameter(target, value).unwrap();
            }
            composite.render(&mut a).unwrap();
            reference.render(&mut b[..53]).unwrap();
            reference.render(&mut b[53..]).unwrap();
            assert_eq!(a, b);
        }
        assert_eq!(patch.nodes.len(), 4);
    }

    #[test]
    fn multi_target_macro_matches_explicit_updates_and_rejects_atomically() {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":110}},
                    {"id":"effect","kind":"pulse"},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"effect","port":"audio_in"}},
                    {"from":{"node":"effect","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let (flat, bindings) = expand(&patch).unwrap();
        let (_, _, definition, ids) = bindings.macros().next().unwrap();
        assert_eq!(definition.members.len(), 2);
        let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
        let mut reference = Engine::prepare(&flat, 48000.0, 128).unwrap();
        let intensity = engine.parameter_target("effect", "intensity").unwrap();
        let rate = reference.parameter_target(&ids[0], "frequency").unwrap();
        let depth = reference.parameter_target(&ids[1], "gain_depth").unwrap();
        assert!(engine.parameter_target(&ids[0], "frequency").is_none());
        assert!(engine.parameter_target("effect", "rate").is_none());
        let mut a = [0.0; 128];
        let mut b = [0.0; 128];
        engine.render(&mut a).unwrap();
        reference.render(&mut b).unwrap();
        assert_eq!(a, b);
        for value in [0.0, 1.0, 0.3, 0.8] {
            engine.set_parameter(intensity, value).unwrap();
            reference.set_parameter(rate, 1.0 + 11.0 * value).unwrap();
            reference.set_parameter(depth, 0.45 * value).unwrap();
            engine.render(&mut a).unwrap();
            reference.render(&mut b[..53]).unwrap();
            reference.render(&mut b[53..]).unwrap();
            assert_eq!(a, b);
        }
        // The second transformed value is in range even when the LFO exceeds
        // its control Nyquist. Neither primitive may change on rejection.
        let mut low = Engine::prepare(&patch, 512.0, 128).unwrap();
        let mut unchanged = Engine::prepare(&patch, 512.0, 128).unwrap();
        let target = low.parameter_target("effect", "intensity").unwrap();
        assert!(low.set_parameter(target, f64::NAN).is_err());
        assert!(low.set_parameter(target, 1.1).is_err());
        assert_eq!(
            low.set_parameter(target, 1.0),
            Err(crate::dsp::ParameterError::FrequencyAboveNyquist)
        );
        low.render(&mut a).unwrap();
        unchanged.render(&mut b).unwrap();
        assert_eq!(a, b);

        // The same public target works in the sample-clock timeline.
        use crate::timeline::{ParameterEvent, Timeline};
        let event = ParameterEvent {
            frame: 17,
            node: "effect".into(),
            parameter: "intensity".into(),
            value: 0.9,
        };
        let mut scheduled =
            Timeline::prepare(Engine::prepare(&patch, 48000.0, 128).unwrap(), &[event]).unwrap();
        let mut manual = Engine::prepare(&patch, 48000.0, 128).unwrap();
        let target = manual.parameter_target("effect", "intensity").unwrap();
        scheduled.render(&mut a).unwrap();
        manual.render(&mut b[..17]).unwrap();
        manual.set_parameter(target, 0.9).unwrap();
        manual.render(&mut b[17..]).unwrap();
        assert_eq!(a, b);
    }

    #[test]
    fn connected_macro_uses_shared_control_and_public_runtime_aliases() {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"source","kind":"lfo","parameters":{"frequency":3}},
                    {"id":"other","kind":"lfo","parameters":{"frequency":7}},
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":110}},
                    {"id":"pulse","kind":"pulse","parameters":{"intensity":0.4,"level":0.6}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"source","port":"control_out"},"to":{"node":"pulse","port":"intensity_in"},"amount":0.5},
                    {"from":{"node":"other","port":"control_out"},"to":{"node":"pulse","port":"intensity_in"},"amount":-0.2},
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"pulse","port":"audio_in"}},
                    {"from":{"node":"pulse","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let explicit: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"source","kind":"lfo","parameters":{"frequency":3}},
                    {"id":"other","kind":"lfo","parameters":{"frequency":7}},
                    {"id":"osc","kind":"oscillator","parameters":{"frequency":110}},
                    {"id":"value","kind":"control_value","parameters":{"value":0.4}},
                    {"id":"rate","kind":"lfo","parameters":{"frequency":1,"frequency_depth":11}},
                    {"id":"gain","kind":"gain","parameters":{"gain":0.6,"gain_depth":0.45}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"rate","port":"control_out"},"to":{"node":"gain","port":"gain_in"}},
                    {"from":{"node":"value","port":"control_out"},"to":{"node":"rate","port":"frequency_in"}},
                    {"from":{"node":"value","port":"control_out"},"to":{"node":"gain","port":"depth_scale_in"}},
                    {"from":{"node":"source","port":"control_out"},"to":{"node":"value","port":"value_in"},"amount":0.5},
                    {"from":{"node":"other","port":"control_out"},"to":{"node":"value","port":"value_in"},"amount":-0.2},
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"gain","port":"audio_in"}},
                    {"from":{"node":"gain","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let original = patch.clone();
        let (flat, bindings) = expand(&patch).unwrap();
        assert_eq!(flat.nodes.len(), 7);
        let (private, _) = bindings
            .resolve("pulse", "intensity", Member::Parameter)
            .unwrap();
        let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
        let mut reference = Engine::prepare(&explicit, 48000.0, 128).unwrap();
        assert!(engine.parameter_target(private, "value").is_none());
        let target = engine.parameter_target("pulse", "intensity").unwrap();
        let reference_target = reference.parameter_target("value", "value").unwrap();
        let edge = &patch.connections[0];
        let reference_edge = &explicit.connections[3];
        let amount = engine.modulation_target(&edge.from, &edge.to).unwrap();
        let reference_amount = reference
            .modulation_target(&reference_edge.from, &reference_edge.to)
            .unwrap();
        let mut a = [0.0; 128];
        let mut b = [0.0; 128];
        for i in 0..50 {
            if i == 9 {
                engine.set_parameter(target, 0.8).unwrap();
                reference.set_parameter(reference_target, 0.8).unwrap();
            }
            if i == 21 {
                engine.set_modulation_amount(amount, -0.75).unwrap();
                reference
                    .set_modulation_amount(reference_amount, -0.75)
                    .unwrap();
            }
            engine.render(&mut a).unwrap();
            reference.render(&mut b[..53]).unwrap();
            reference.render(&mut b[53..]).unwrap();
            assert_eq!(a, b);
        }
        assert_eq!(patch, original);
        let mut unconnected = patch.clone();
        unconnected
            .connections
            .retain(|edge| edge.to.port != "intensity_in");
        let (flat, _) = expand(&unconnected).unwrap();
        assert!(!flat
            .nodes
            .iter()
            .any(|node| node.kind == NodeKind::ControlValue));
        assert_eq!(
            Engine::prepare(&unconnected, 48000.0, 128)
                .unwrap()
                .kernel_count(),
            4
        );
    }

    #[test]
    fn fm_voice_score_matches_explicit_graph_and_respects_rests() {
        use crate::score::{Note, Score, Track, Voice};
        use crate::timeline::Timeline;

        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"voice","kind":"fm_voice","parameters":{"brightness":0.7}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"voice","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let explicit: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"mod","kind":"oscillator","parameters":{"frequency":880}},
                    {"id":"tone","kind":"gain","parameters":{"gain":0.7}},
                    {"id":"carrier","kind":"oscillator","parameters":{"frequency":440,"frequency_depth":440}},
                    {"id":"level","kind":"gain","parameters":{"gain":0}},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"mod","port":"audio_out"},"to":{"node":"tone","port":"audio_in"}},
                    {"from":{"node":"tone","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"}},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"level","port":"audio_in"}},
                    {"from":{"node":"level","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let score = Score {
            bpm: 120,
            tracks: vec![Track {
                voice: Voice::Gain {
                    pitch_node: "voice".into(),
                    gain_node: "voice".into(),
                },
                notes: vec![
                    Note {
                        tick: 10,
                        duration_ticks: 20,
                        midi: 69,
                        velocity: 32,
                    },
                    Note {
                        tick: 40,
                        duration_ticks: 20,
                        midi: 57,
                        velocity: 64,
                    },
                ],
            }],
        };
        let events = score.compile(48000, 1750).unwrap();
        let mut reference_events = Vec::new();
        for event in &events {
            if event.parameter == "frequency" {
                for (node, parameter, scale) in [
                    ("mod", "frequency", 2.0),
                    ("carrier", "frequency", 1.0),
                    ("carrier", "frequency_depth", 1.0),
                ] {
                    let mut mapped = event.clone();
                    mapped.node = node.into();
                    mapped.parameter = parameter.into();
                    mapped.value *= scale;
                    reference_events.push(mapped);
                }
            } else {
                let mut mapped = event.clone();
                mapped.node = "level".into();
                reference_events.push(mapped);
            }
        }
        let engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
        assert_eq!(engine.kernel_count(), 5);
        let reference = Engine::prepare(&explicit, 48000.0, 128).unwrap();
        let mut timeline = Timeline::prepare(engine, &events).unwrap();
        let mut reference = Timeline::prepare(reference, &reference_events).unwrap();
        let mut a = [0.0; 1750];
        let mut b = [0.0; 1750];
        for block in a.chunks_mut(128) {
            timeline.render(block).unwrap();
        }
        for block in b.chunks_mut(53) {
            reference.render(block).unwrap();
        }
        assert_eq!(a, b);
        for rest in [&a[..250], &a[750..1000], &a[1500..]] {
            assert!(rest.iter().all(|&sample| sample == 0.0));
        }
        assert!(a[250..750].iter().any(|sample| sample.abs() > 0.1));
        assert!(a[1000..1500].iter().any(|sample| sample.abs() > 0.2));
    }

    #[test]
    fn instances_are_independent_and_outputs_resolve_modulation_edges() {
        let patch: Patch = serde_json::from_str(
            r#"{
                "schema_version":1,
                "nodes":[
                    {"id":"osc","kind":"oscillator"},
                    {"id":"a","kind":"tremolo"},
                    {"id":"b","kind":"tremolo"},
                    {"id":"carrier","kind":"oscillator"},
                    {"id":"out","kind":"output"}
                ],
                "connections":[
                    {"from":{"node":"osc","port":"audio_out"},"to":{"node":"a","port":"audio_in"}},
                    {"from":{"node":"a","port":"audio_out"},"to":{"node":"b","port":"audio_in"}},
                    {"from":{"node":"b","port":"audio_out"},"to":{"node":"carrier","port":"frequency_in"},"amount":0.25},
                    {"from":{"node":"carrier","port":"audio_out"},"to":{"node":"out","port":"audio_in"}}
                ]
            }"#,
        )
        .unwrap();
        let mut engine = Engine::prepare(&patch, 48000.0, 128).unwrap();
        let a = engine.parameter_target("a", "rate").unwrap();
        let b = engine.parameter_target("b", "rate").unwrap();
        assert_ne!(a, b);
        engine.set_parameter(a, 2.0).unwrap();
        let edge = &patch.connections[2];
        let target = engine.modulation_target(&edge.from, &edge.to).unwrap();
        engine.set_modulation_amount(target, -0.5).unwrap();
        let mut output = [0.0; 128];
        engine.render(&mut output).unwrap();
        assert!(output.iter().all(|sample| sample.is_finite()));
        assert!(output.iter().any(|sample| sample.abs() > 0.1));
    }
}
