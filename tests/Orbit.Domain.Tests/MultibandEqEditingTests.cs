using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Models;
using Orbit.Audio.Analysis;
using Orbit.Domain.Nodes.Processors;
using Xunit;

namespace Orbit.Domain.Tests;

public sealed class MultibandEqEditingTests
{
    [Fact]
    public void AddMoveRemoveAndUndoAreAtomicAndStaleEditsAreIgnored()
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var graphId = session.GraphId;
        var node = session.Execute(new AddNodeCommand(graphId, MultibandEqProcessor.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        double Value(string key) => session.Snapshot.GetNode(node.Id).Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(1, key)).BaseValue;
        var add = new SetMultibandEqBandCommand(graphId, node.Id, 1, 0, 1000, 0, true, 80, 6);
        Assert.True(session.Execute(add).Changed);
        Assert.Equal(1, Value("enabled"));
        Assert.Equal(80, Value("frequency"));
        Assert.Equal(6, Value("gain"));
        Assert.False(session.Execute(add).Changed);
        var move = add with { ExpectedEnabled = 1, ExpectedFrequency = 80, ExpectedGain = 6, Frequency = 200, Gain = -4 };
        Assert.True(session.Execute(move).Changed);
        Assert.Equal(200, Value("frequency"));
        Assert.Equal(-4, Value("gain"));
        session.Undo();
        Assert.Equal(80, Value("frequency"));
        Assert.Equal(6, Value("gain"));
        Assert.True(session.Execute(move with { Enabled = false, Frequency = 80, Gain = 6 }).Changed);
        Assert.Equal(0, Value("enabled"));
        session.Undo();
        Assert.Equal(1, Value("enabled"));
        session.Undo();
        Assert.Equal(0, Value("enabled"));
        Assert.Equal(1000, Value("frequency"));
        Assert.Equal(0, Value("gain"));
    }

    [Fact]
    public void LivePointGestureCoalescesBothAxesAndCancellationPreservesRedo()
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var graphId = session.GraphId;
        var node = session.Execute(new AddNodeCommand(graphId, MultibandEqProcessor.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        session.Execute(new SetMultibandEqBandCommand(graphId, node.Id, 1, 0, 1000, 0, true, 80, 6));
        double Value(string key) => session.Snapshot.GetNode(node.Id).Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(1, key)).BaseValue;
        var gesture = Guid.NewGuid();
        var first = new MoveMultibandEqBandCommand(graphId, node.Id, 1, 1, 80, 6, 200, -4);
        var second = first with { ExpectedFrequency = 200, ExpectedGain = -4, Frequency = 400, Gain = 3, Continuation = true };
        Assert.True(session.Execute(first, gesture).Changed);
        Assert.True(session.Execute(second, gesture).Changed);
        Assert.Equal(400, Value("frequency"));
        Assert.Equal(3, Value("gain"));
        session.CompleteHistoryGesture(gesture);
        session.Undo();
        Assert.Equal(80, Value("frequency"));
        Assert.Equal(6, Value("gain"));
        Assert.True(session.CanRedo);
        var cancelled = Guid.NewGuid();
        Assert.True(session.Execute(first, cancelled).Changed);
        Assert.True(session.Execute(second, cancelled).Changed);
        Assert.True(session.CancelParameterGesture(cancelled).Changed);
        Assert.Equal(80, Value("frequency"));
        Assert.Equal(6, Value("gain"));
        Assert.True(session.CanRedo);
        Assert.False(session.Execute(second with { ExpectedFrequency = 80, ExpectedGain = 6 }, cancelled).Changed);
        session.Redo();
        Assert.Equal(400, Value("frequency"));
        Assert.Equal(3, Value("gain"));
    }

    [Fact]
    public void InterveningEditRejectsDelayedContinuationAndPreservesBandQ()
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var graphId = session.GraphId;
        var node = session.Execute(new AddNodeCommand(graphId, MultibandEqProcessor.NodeType)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        session.Execute(new SetMultibandEqBandCommand(graphId, node.Id, 1, 0, 1000, 0, true, 80, 6));
        var gesture = Guid.NewGuid();
        var first = new MoveMultibandEqBandCommand(graphId, node.Id, 1, 1, 80, 6, 200, -4);
        Assert.True(session.Execute(first, gesture).Changed);
        var q = node.Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(1, "q"));
        session.Execute(new SetParameterValueCommand(graphId, new Orbit.Domain.Parameters.ParameterAddress(node.Id, q.Id), 3));
        Assert.False(session.Execute(first with { ExpectedFrequency = 200, ExpectedGain = -4, Frequency = 400, Gain = 3, Continuation = true }, gesture).Changed);
        Assert.False(session.CancelParameterGesture(gesture).Changed);
        Assert.Equal(3, session.Snapshot.GetNode(node.Id).Parameters.Single(p => p.Id == q.Id).BaseValue);
        Assert.Equal(200, session.Snapshot.GetNode(node.Id).Parameters.Single(p => p.Definition.Key == MultibandEqProcessor.BandKey(1, "frequency")).BaseValue);
    }

    [Theory]
    [InlineData(44100)]
    [InlineData(48000)]
    public void CascadeSumsBellResponseAtExactCenterAndIsFlatWhenEmpty(int rate)
    {
        var analyzer = new ProcessorResponseAnalyzer();
        var bell = new ProcessorResponseParameters(ProcessorResponseKind.Peaking, 1000, 2, 6);
        var curve = analyzer.CalculateCascade([bell, bell], rate);
        Assert.Equal(12, curve.Single(point => point.Frequency == 1000).Decibels, 8);
        Assert.All(analyzer.CalculateCascade([], rate), point => Assert.Equal(0, point.Decibels));
        Assert.All(analyzer.CalculateCascade([bell, bell with { GainDb = -6 }], rate),
            point => Assert.Equal(0, point.Decibels, 8));
    }
}
