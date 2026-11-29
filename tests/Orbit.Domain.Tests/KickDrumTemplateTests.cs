using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Persistence;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Ports;
using Xunit;

namespace Orbit.Domain.Tests;

public sealed class KickDrumTemplateTests
{
    [Fact]
    public void NativeDrumHasOnlyThreeModulatableControlsAndTypedTrigger()
    {
        var drum = new KickDrumGenerator(Guid.NewGuid());
        Assert.Equal(new[] { "Trigger", "Power", "Size", "Damping" }, drum.Inputs.Select(p => p.Name));
        Assert.Equal(SignalType.Trigger, drum.Inputs[0].SignalType);
        Assert.All(drum.Inputs.Skip(1), port => Assert.Equal(SignalType.Modulation, port.SignalType));
        Assert.Equal(SignalType.Audio, Assert.Single(drum.Outputs).SignalType);
        Assert.Equal(new[] { .7, .5, .45 }, drum.Parameters.Select(p => p.BaseValue));
        Assert.All(drum.Parameters, p => Assert.True(p.Definition.CanModulate));
        Assert.DoesNotContain(KickDrumTemplate.PresetKey, BuiltInNodes.CreateEditorRegistry().RegisteredTypes);
    }

    [Fact]
    public void NativeDrumCompilesAndSurvivesRoundTripWithConnectedControls()
    {
        var registry = BuiltInNodes.CreateEditorRegistry();
        using var session = new PatchSession(registry);
        var drum = Add(KickDrumGenerator.NodeType);
        var trigger = Add(ManualTriggerGenerator.NodeType);
        var modulation = Add(OscillatorGenerator.NodeType);
        var master = Add(MasterOutput.NodeType);
        Wire(trigger, drum, 0);
        Wire(drum, master, 0);
        for (var i = 1; i < drum.Inputs.Count; i++)
            Wire(modulation, drum, i, 0.25);

        var compiler = FaustGraphCompiler.CreateBuiltIn();
        var program = compiler.Compile(session.Snapshot, enableMacroModulation: true);
        var serializer = new PatchDocumentSerializer();
        var json = serializer.Serialize(serializer.Capture(session, 120, session.GraphId, []));
        using var loaded = serializer.Restore(serializer.Deserialize(json), registry);
        var restored = compiler.Compile(loaded.Snapshot, enableMacroModulation: true);
        Assert.Equal(program.Source, restored.Source);
        Assert.Equal(program.InitialControlValues().OrderBy(p => p.Key), restored.InitialControlValues().OrderBy(p => p.Key));
        session.Execute(new SetParameterValueCommand(session.GraphId, new(drum.Id, drum.Parameters[0].Id), 0));
        Assert.Equal(program.Source, compiler.Compile(session.Snapshot, enableMacroModulation: true).Source);

        GraphNodeSnapshot Add(string key) => session.Execute(new AddNodeCommand(session.GraphId, key))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        void Wire(GraphNodeSnapshot source, GraphNodeSnapshot destination, int input, double amount = 1) =>
            session.Execute(new ConnectNodesCommand(session.GraphId, new(source.Id, source.Outputs[0].Id),
                new(destination.Id, destination.Inputs[input].Id), amount));
    }
}
