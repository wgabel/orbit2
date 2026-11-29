using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Composites;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Nodes.Processors;

namespace Orbit.Application.Graphs;

/// <summary>
/// Initial catalog composition. Adding a node type requires registration here,
/// not changes to graph ownership or the eventual canvas editor.
/// </summary>
public static class BuiltInNodes
{
    public static NodeRegistry CreateRegistry()
    {
        var registry = new NodeRegistry();
        registry.Register(OscillatorGenerator.NodeType, id => new OscillatorGenerator(id), "Oscillator");
        registry.Register(PitchControlGenerator.NodeType, id => new PitchControlGenerator(id), "Pitch Control");
        registry.Register(NoteSequencerGenerator.NodeType, id => new NoteSequencerGenerator(id), "Note Sequencer");
        registry.Register(NoteSourceGenerator.NodeType, id => new NoteSourceGenerator(id), "Note Source");
        registry.Register(TriggerHoldGenerator.NodeType, id => new TriggerHoldGenerator(id), "Trigger Hold");
        registry.Register(EnvelopeGenerator.NodeType, id => new EnvelopeGenerator(id), "Envelope");
        registry.Register(SignalToTriggerGenerator.NodeType, id => new SignalToTriggerGenerator(id), "Signal to Trigger");
        registry.Register(SignalToGateGenerator.NodeType, id => new SignalToGateGenerator(id), "Signal to Gate");
        registry.Register(ManualTriggerGenerator.NodeType, id => new ManualTriggerGenerator(id), "Manual Trigger");
        registry.Register(GateGenerator.NodeType, id => new GateGenerator(id), "Gate");
        registry.Register(ClockGenerator.NodeType, id => new ClockGenerator(id), "Clock");
        registry.Register(NoiseGenerator.NodeType, id => new NoiseGenerator(id), "Noise");
        registry.Register(KickDrumGenerator.NodeType, id => new KickDrumGenerator(id), "Kick Drum");
        registry.Register(PhysicalPluckGenerator.NodeType, id => new PhysicalPluckGenerator(id), "Physical Pluck");
        registry.Register(PhysicalMarimbaGenerator.NodeType, id => new PhysicalMarimbaGenerator(id), "Physical Marimba");
        foreach (var kind in Enum.GetValues<PhysicalSustainedKind>())
            registry.Register(PhysicalSustainedGenerator.TypeFor(kind), id => new PhysicalSustainedGenerator(id, kind), PhysicalSustainedGenerator.NameFor(kind));
        registry.Register(DrawbarOrganGenerator.NodeType, id => new DrawbarOrganGenerator(id), "Drawbar Organ");
        registry.Register(PhysicalViolinGenerator.NodeType, id => new PhysicalViolinGenerator(id), "Physical Violin (experimental)");
        registry.Register(PhysicalBrassGenerator.NodeType, id => new PhysicalBrassGenerator(id), "Physical Brass");
        registry.Register(PhysicalElectricGuitarGenerator.NodeType, id => new PhysicalElectricGuitarGenerator(id), "Physical Electric Guitar");
        registry.Register(GainProcessor.NodeType, id => new GainProcessor(id), "Gain");
        registry.Register(MixerProcessor.NodeType, id => new MixerProcessor(id), "Mixer");
        registry.Register(FilterProcessor.NodeType, id => new FilterProcessor(id), "Filter");
        registry.Register(ParametricEqProcessor.NodeType, id => new ParametricEqProcessor(id), "Parametric EQ");
        registry.Register(MultibandEqProcessor.NodeType, id => new MultibandEqProcessor(id), "Multiband EQ");
        registry.Register(DelayProcessor.NodeType, id => new DelayProcessor(id), "Delay");
        registry.Register(ReverbProcessor.NodeType, id => new ReverbProcessor(id), "Reverb");
        registry.Register(ResonatorProcessor.NodeType, id => new ResonatorProcessor(id), "Resonator");
        registry.Register(DistortionProcessor.NodeType, id => new DistortionProcessor(id), "Distortion");
        registry.Register(LimiterProcessor.NodeType, id => new LimiterProcessor(id), "Limiter");
        registry.Register(ChorusProcessor.NodeType, id => new ChorusProcessor(id), "Chorus");
        registry.Register(RotarySpeakerProcessor.NodeType, id => new RotarySpeakerProcessor(id), "Rotary Speaker");
        registry.Register(MasterOutput.NodeType, id => new MasterOutput(id), "Master output");
        return registry;
    }

    /// <summary>Editable patch catalog, including the starter composite template.
    /// The leaf registry remains available for callers providing their own composite factories.</summary>
    public static NodeRegistry CreateEditorRegistry()
    {
        var registry = CreateRegistry();
        registry.Register(CompositeNode.NodeType, DroneTemplate.Create, "Drone (composite)");
        registry.RegisterCompositePreset(DroneTemplate.LayeredPresetKey, "Drone — Layered fifth", DroneTemplate.CreateLayered);
        registry.RegisterCompositePreset(ImpactTemplate.PresetKey, "Impact — AD percussion", ImpactTemplate.Create);
        InstrumentTemplates.Register(registry);
        ModalInstrumentTemplates.Register(registry);
        return registry;
    }
}
