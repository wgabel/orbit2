using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Persistence;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Ports;
using Xunit;

namespace Orbit.Domain.Tests;

public sealed class KickDrumTemplateTests
{
    [Fact]
    public void TwoExcitedCarriersHaveIndependentTriggerEnvelopesAndNonOverlappingMacros()
    {
        var drum = KickDrumTemplate.Create(Guid.NewGuid());
        var graph = drum.InternalGraph;
        Assert.Equal(new[] { "Trigger", "Power", "Size", "Damping" }, drum.Inputs.Select(p => p.Name));
        Assert.Equal(SignalType.Trigger, drum.Inputs[0].SignalType);
        Assert.All(drum.Inputs.Skip(1), port => Assert.Equal(SignalType.Modulation, port.SignalType));
        Assert.Equal(SignalType.Audio, Assert.Single(drum.Outputs).SignalType);
        Assert.Equal(2, graph.Nodes.OfType<OscillatorGenerator>().Count());
        Assert.Equal(2, graph.Nodes.OfType<NoiseGenerator>().Count());
        Assert.Single(graph.Nodes.OfType<FilterProcessor>());
        Assert.Equal(5, graph.Nodes.OfType<ParametricEqProcessor>().Count());
        Assert.Single(graph.Nodes.OfType<DelayProcessor>());
        Assert.Equal(4, graph.Nodes.OfType<GainProcessor>().Count());
        Assert.Equal(5, graph.Nodes.OfType<EnvelopeGenerator>().Count());
        Assert.Equal(6, graph.Connections.Count(c => c.Source.NodeId == drum.InputRack.Id &&
            c.Source.PortId == drum.Inputs[0].Id));
        Assert.All(graph.Nodes.OfType<EnvelopeGenerator>(), envelope =>
        {
            Assert.Equal(1d, envelope.Parameters.Single(p => p.Definition.Key == EnvelopeGenerator.TriggerSourceKey).BaseValue);
            Assert.Single(graph.Connections.Where(c => c.Destination.NodeId == envelope.Id &&
                c.Destination.PortId == envelope.Inputs.Single(p => p.Key == EnvelopeGenerator.EventTriggerPortKey).Id));
        });
        Assert.Equal(new[] { "Power", "Size", "Damping" }, drum.Macros.Select(m => m.Name));
        Assert.Equal(drum.Inputs.Skip(1).Select(p => (Guid?)p.Id), drum.Macros.Select(m => m.ModulationInputId));
        var targets = drum.Macros.SelectMany(m => m.Mapping.Bindings).Select(b => b.Target).ToArray();
        Assert.Equal(targets.Length, targets.Distinct().Count());
        var hold = Assert.Single(graph.Nodes.OfType<TriggerHoldGenerator>());
        var power = Assert.Single(drum.Macros[0].Mapping.Bindings);
        Assert.Equal(hold.Id, power.Target.NodeId);
        Assert.Equal(0d, power.AtZero);
        Assert.Equal(1d, power.AtOne);
        var gains = graph.Connections.Where(c => c.Source.NodeId == hold.Id &&
            graph.GetNode(c.Destination.NodeId) is GainProcessor).ToArray();
        Assert.Equal(4, gains.Length);
        var mixer = Assert.Single(graph.Nodes.OfType<MixerProcessor>());
        var levels = gains.Where(c => graph.Connections.Any(edge => edge.Source.NodeId == c.Destination.NodeId && edge.Destination.NodeId == mixer.Id)).ToArray();
        Assert.Equal(2, levels.Length);
        Assert.True(levels.Sum(c => c.Amount) < 1);
        foreach (var voice in graph.Nodes.OfType<OscillatorGenerator>())
        {
            var phase = voice.Inputs.Single(p => p.Key == "phase-modulation-in");
            var excitation = Assert.Single(graph.Connections.Where(c => c.Destination.NodeId == voice.Id && c.Destination.PortId == phase.Id));
            Assert.InRange(excitation.Amount, 1, 180);
            Assert.IsType<GainProcessor>(graph.GetNode(excitation.Source.NodeId));
            Assert.Equal(180d, voice.Parameters.Single(p => p.Definition.Key == "phase").BaseValue);
        }
        Assert.All(graph.Nodes.OfType<NoiseGenerator>(), noise =>
        {
            var edge = Assert.Single(graph.Connections.Where(c => c.Source.NodeId == noise.Id));
            Assert.IsType<GainProcessor>(graph.GetNode(edge.Destination.NodeId));
        });
        Assert.All(graph.Nodes.OfType<GainProcessor>(), g => Assert.Equal(0d, g.Parameters.Single().BaseValue));
        var independent = KickDrumTemplate.Create(Guid.NewGuid());
        Assert.Empty(graph.Nodes.Select(n => n.Id).Intersect(independent.InternalGraph.Nodes.Select(n => n.Id)));
    }

    [Fact]
    public void ConnectedMacrosCompileAndSurviveNativeRoundTrip()
    {
        var registry = BuiltInNodes.CreateEditorRegistry();
        using var session = new PatchSession(registry);
        var drum = Add(KickDrumTemplate.PresetKey);
        var trigger = Add(ManualTriggerGenerator.NodeType);
        var modulation = Add(OscillatorGenerator.NodeType);
        var master = Add(MasterOutput.NodeType);
        Wire(trigger, drum, 0);
        Wire(drum, master, 0);
        for (var i = 1; i < drum.Inputs.Count; i++)
            Wire(modulation, drum, i, 0.25);

        var compiler = FaustGraphCompiler.CreateBuiltIn();
        var program = compiler.Compile(session.Snapshot, enableMacroModulation: true);
        Assert.Equal(3, program.MacroControls.Count);
        var serializer = new PatchDocumentSerializer();
        var json = serializer.Serialize(serializer.Capture(session, 120, session.GraphId, []));
        using var loaded = serializer.Restore(serializer.Deserialize(json), registry);
        var restored = compiler.Compile(loaded.Snapshot, enableMacroModulation: true);
        Assert.Equal(program.Source, restored.Source);
        Assert.Equal(program.InitialControlValues().OrderBy(p => p.Key), restored.InitialControlValues().OrderBy(p => p.Key));
        var macro = drum.Composite!.Macros[0];
        session.Execute(new SetCompositeMacroValueCommand(session.GraphId, drum.Id, macro.Id, 0));
        Assert.Equal(program.Source, compiler.Compile(session.Snapshot, enableMacroModulation: true).Source);

        GraphNodeSnapshot Add(string key) => session.Execute(new AddNodeCommand(session.GraphId, key))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        void Wire(GraphNodeSnapshot source, GraphNodeSnapshot destination, int input, double amount = 1) =>
            session.Execute(new ConnectNodesCommand(session.GraphId, new(source.Id, source.Outputs[0].Id),
                new(destination.Id, destination.Inputs[input].Id), amount));
    }
}
