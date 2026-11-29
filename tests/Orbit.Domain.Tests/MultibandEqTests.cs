using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;
using Xunit;

namespace Orbit.Domain.Tests;

public sealed class MultibandEqTests
{
    [Fact]
    public void EightSlotsHaveStableKeysIndependentIdentitiesAndNeutralDefaults()
    {
        var registry = BuiltInNodes.CreateRegistry();
        var first = registry.Create(MultibandEqProcessor.NodeType);
        var second = registry.Create(MultibandEqProcessor.NodeType);
        Assert.Equal(40, first.Parameters.Count);
        Assert.Equal("audio-in", Assert.Single(first.Inputs).Key);
        Assert.Equal("audio-out", Assert.Single(first.Outputs).Key);
        Assert.All(first.Inputs.Concat(first.Outputs), port => Assert.Equal(SignalType.Audio, port.SignalType));
        Assert.All(first.Parameters, parameter =>
        {
            Assert.False(parameter.Definition.CanModulate);
            Assert.Null(parameter.ModulationPortId);
        });
        Assert.Equal(first.Parameters.Select(p => p.Definition.Key), second.Parameters.Select(p => p.Definition.Key));
        Assert.Empty(first.Parameters.Select(p => p.Id).Intersect(second.Parameters.Select(p => p.Id)));
        for (var band = 1; band <= MultibandEqProcessor.BandCount; band++)
        {
            var enabled = first.Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(band, "enabled"));
            Assert.Equal(0, enabled.BaseValue);
            Assert.False(enabled.Definition.CanModulate);
            Assert.False(enabled.Definition.RequiresRecompile);
            var mode = first.Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(band, "mode"));
            Assert.Equal(0, mode.BaseValue);
            Assert.True(mode.Definition.RequiresRecompile);
            Assert.False(mode.Definition.CanModulate);
            Assert.Equal(6, mode.Definition.Choices!.Count);
        }
        Assert.Throws<ArgumentOutOfRangeException>(() => MultibandEqProcessor.BandKey(9, "gain"));
    }

    [Fact]
    public void CutModesDeactivateGainWithoutReplacingPortsAndRecompileOnlyOnTypeChanges()
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var graphId = session.GraphId;
        var source = session.Execute(new AddNodeCommand(graphId, OscillatorGenerator.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        var eq = session.Execute(new AddNodeCommand(graphId, MultibandEqProcessor.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        var master = session.Execute(new AddNodeCommand(graphId, MasterOutput.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        session.Execute(new ConnectNodesCommand(graphId, new(source.Id, source.Outputs[0].Id), new(eq.Id, eq.Inputs[0].Id)));
        session.Execute(new ConnectNodesCommand(graphId, new(eq.Id, eq.Outputs[0].Id), new(master.Id, master.Inputs[0].Id)));
        var gain = eq.Parameters.Single(p => p.Definition.Key == "band-1-gain");
        var mode = eq.Parameters.Single(p => p.Definition.Key == "band-1-mode");
        var compiler = FaustGraphCompiler.CreateBuiltIn();
        var original = compiler.Compile(session.Snapshot);
        session.Execute(new SetParameterValueCommand(graphId, new(eq.Id, mode.Id), (int)MultibandEqMode.LowCut));
        var cut = session.Snapshot.GetNode(eq.Id);
        Assert.False(cut.IsParameterActive(cut.Parameters.Single(p => p.Id == gain.Id)));
        Assert.Null(gain.ModulationPortId);
        Assert.Single(cut.Inputs);
        Assert.Single(cut.Outputs);
        Assert.Equal(eq.Inputs.Select(p => p.Id), cut.Inputs.Select(p => p.Id));
        var changed = compiler.Compile(session.Snapshot);
        Assert.NotEqual(original.Source, changed.Source);
        Assert.DoesNotContain(changed.Controls, c => c.Address.ParameterId == gain.Id);
        session.Execute(new SetParameterValueCommand(graphId, new(eq.Id, mode.Id), (int)MultibandEqMode.Bell));
        Assert.Equal(original.Source, compiler.Compile(session.Snapshot).Source);
    }

    [Fact]
    public void AllBandControlsRemainStableWhenEnablingAndEditingEighthBand()
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var graphId = session.GraphId;
        var source = session.Execute(new AddNodeCommand(graphId, OscillatorGenerator.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        var eq = session.Execute(new AddNodeCommand(graphId, MultibandEqProcessor.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        var master = session.Execute(new AddNodeCommand(graphId, MasterOutput.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        session.Execute(new ConnectNodesCommand(graphId, new(source.Id, source.Outputs[0].Id), new(eq.Id, eq.Inputs[0].Id)));
        session.Execute(new ConnectNodesCommand(graphId, new(eq.Id, eq.Outputs[0].Id), new(master.Id, master.Inputs[0].Id)));
        var compiler = FaustGraphCompiler.CreateBuiltIn();
        var before = compiler.Compile(session.Snapshot);
        foreach (var (key, value) in new[] { ("enabled", 1.0), ("frequency", 80.0), ("gain", 6.0), ("q", 2.0) })
        {
            var parameter = eq.Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(8, key));
            session.Execute(new SetParameterValueCommand(graphId, new ParameterAddress(eq.Id, parameter.Id), value));
        }
        var after = compiler.Compile(session.Snapshot);
        Assert.Equal(before.Source, after.Source);
        Assert.Equal(before.Controls.Select(c => c.Name), after.Controls.Select(c => c.Name));
        Assert.Contains("eq_band_8", after.Source);
        Assert.All(after.Controls.Where(c => c.Address.NodeId == eq.Id), control => Assert.Null(control.MeterName));
        Assert.Equal(32, after.Controls.Count(c => c.Address.NodeId == eq.Id));
        Assert.NotEqual(before.InitialControlValues().Values.ToArray(), after.InitialControlValues().Values.ToArray());
    }
}
