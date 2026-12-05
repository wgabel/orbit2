//! Registered composite definitions and application-thread expansion.
//! A document instance retains its public identity; private nodes exist only
//! in a prepared graph. The audio callback never sees a composite kernel.
use crate::graph::{Connection, Endpoint, Node, NodeKind, Patch, ValidationError};
use std::borrow::Cow;
use std::collections::{BTreeMap, BTreeSet};

/// One public member maps directly to one primitive component member.
/// Direct aliases preserve units and ranges; multi-target transforms are later work.
struct Binding {
    name: &'static str,
    component: usize,
    member: &'static str,
}

struct Wire {
    from: usize,
    output: &'static str,
    to: usize,
    input: &'static str,
    amount: f64,
}

struct Definition {
    components: &'static [NodeKind],
    wires: &'static [Wire],
    inputs: &'static [Binding],
    outputs: &'static [Binding],
    parameters: &'static [Binding],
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
};

fn definition(kind: NodeKind) -> Option<&'static Definition> {
    match kind {
        NodeKind::Tremolo => Some(&TREMOLO),
        _ => None,
    }
}

struct Instance {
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
    let mut flat = Patch::default();
    for node in &patch.nodes {
        let Some(spec) = definition(node.kind) else {
            flat.nodes.push(node.clone());
            continue;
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
