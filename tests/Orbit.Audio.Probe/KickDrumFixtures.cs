using System.Text.Json;
using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Persistence;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;

/// <summary>Render the actual native instrument, not an independently synthesized approximation.</summary>
internal static class KickDrumFixtures
{
    public static void Write(string directory)
    {
        var registry = BuiltInNodes.CreateEditorRegistry();
        using var session = new PatchSession(registry);
        var root = session.GraphId;
        var drum = Add(KickDrumGenerator.NodeType);
        var trigger = Add(ManualTriggerGenerator.NodeType);
        var master = Add(MasterOutput.NodeType);
        Wire(trigger, drum);
        Wire(drum, master);
        var parameters = drum.Parameters;
        var compiler = FaustGraphCompiler.CreateBuiltIn();
        string? source = null;
        int phaseChannels = 0, actionCount = 0, actionIndex = -1;
        var cases = new List<object>();
        foreach (var (name, power, size, damping) in new[]
        {
            ("default", .7, .5, .45),
            ("silent", 0d, .5, .45),
            ("soft", .2, .5, .45),
            ("hard", 1d, .5, .45),
            ("small", .7, 0d, 0d),
            ("large", .7, 1d, 0d),
            ("hard-small", 1d, 0d, 0d),
            ("hard-large", 1d, 1d, 0d),
            ("ringing", .7, .5, 0d),
            ("tight", .7, .5, 1d)
        })
        {
            foreach (var (parameter, value) in parameters.Zip(new[] { power, size, damping }))
                session.Execute(new SetParameterValueCommand(root, new(drum.Id, parameter.Id), value));
            var program = compiler.Compile(session.Snapshot, enableMacroModulation: true);
            source ??= program.Source;
            if (source != program.Source)
                throw new InvalidOperationException("Kick Drum base edits changed generated source.");
            phaseChannels = program.TransportInputChannels;
            actionCount = program.RhythmicInputs.Count;
            actionIndex = program.RhythmicInputs.ToList().FindIndex(input => input.NodeId == trigger.Id);
            if (actionCount != 1 || actionIndex != 0)
                throw new InvalidOperationException("Expected a single reachable manual Trigger lane.");
            cases.Add(new { name, power, size, damping, values = program.InitialControlValues() });
        }
        File.WriteAllText(Path.Combine(directory, "kick-drum.json"), JsonSerializer.Serialize(new
        {
            source, phaseChannels, actionCount, actionIndex, cases
        }));

        // Export the exact native instrument graph with its Manual Trigger and default controls.
        foreach (var (parameter, value) in parameters.Zip(new[] { .7, .5, .45 }))
            session.Execute(new SetParameterValueCommand(root, new(drum.Id, parameter.Id), value));
        var serializer = new PatchDocumentSerializer();
        File.WriteAllText(Path.Combine(directory, "kick-drum-native.orbit2.json"),
            serializer.Serialize(serializer.Capture(session, 120, root, [])));
        WriteVelocity(directory);

        GraphNodeSnapshot Add(string key) => session.Execute(new AddNodeCommand(root, key))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        void Wire(GraphNodeSnapshot from, GraphNodeSnapshot to) =>
            session.Execute(new ConnectNodesCommand(root, new(from.Id, from.Outputs[0].Id), new(to.Id, to.Inputs[0].Id)));
    }

    private static void WriteVelocity(string directory)
    {
        using var session = new PatchSession(BuiltInNodes.CreateEditorRegistry());
        var root = session.GraphId;
        var drum = Add(KickDrumGenerator.NodeType);
        var sequence = Add(NoteSequencerGenerator.NodeType);
        var master = Add(MasterOutput.NodeType);
        session.Execute(new SetParameterValueCommand(root, new(sequence.Id,
            sequence.Parameters.Single(p => p.Definition.Key == NoteSequencerGenerator.ArticulationKey).Id), 1));
        session.Execute(new SetParameterValueCommand(root, new(drum.Id, drum.Parameters[0].Id), 0));
        Wire(sequence, "trigger-out", drum, 0);
        Wire(sequence, "velocity-out", drum, 1);
        Wire(drum, drum.Outputs[0].Key, master, 0);
        var program = FaustGraphCompiler.CreateBuiltIn().Compile(session.Snapshot, enableMacroModulation: true);
        if (program.RhythmicInputs.Count != 1 || program.TransportInputChannels != 0)
            throw new InvalidOperationException("Expected one sequence action lane and no transport inputs.");
        File.WriteAllText(Path.Combine(directory, "kick-drum-velocity.json"), JsonSerializer.Serialize(new
        {
            source = program.Source, values = program.InitialControlValues()
        }));
        GraphNodeSnapshot Add(string key) => session.Execute(new AddNodeCommand(root, key))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        void Wire(GraphNodeSnapshot from, string key, GraphNodeSnapshot to, int index) =>
            session.Execute(new ConnectNodesCommand(root, new(from.Id, from.Outputs.Single(p => p.Key == key).Id),
                new(to.Id, to.Inputs[index].Id)));
    }
}
