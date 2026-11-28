using System.Text.Json;
using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;

/// <summary>Render the actual candidate, not an independently synthesized approximation.</summary>
internal static class KickDrumFixtures
{
    public static void Write(string directory)
    {
        var registry = BuiltInNodes.CreateEditorRegistry();
        registry.RegisterCompositePreset(KickDrumTemplate.PresetKey, "Kick Drum", KickDrumTemplate.Create);
        using var session = new PatchSession(registry);
        var root = session.GraphId;
        var drum = Add(KickDrumTemplate.PresetKey);
        var trigger = Add(ManualTriggerGenerator.NodeType);
        var master = Add(MasterOutput.NodeType);
        Wire(trigger, drum);
        Wire(drum, master);
        var macros = drum.Composite!.Macros;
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
            ("ringing", .7, .5, 0d),
            ("tight", .7, .5, 1d)
        })
        {
            foreach (var (macro, value) in macros.Zip(new[] { power, size, damping }))
                session.Execute(new SetCompositeMacroValueCommand(root, drum.Id, macro.Id, value));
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

        GraphNodeSnapshot Add(string key) => session.Execute(new AddNodeCommand(root, key))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        void Wire(GraphNodeSnapshot from, GraphNodeSnapshot to) =>
            session.Execute(new ConnectNodesCommand(root, new(from.Id, from.Outputs[0].Id), new(to.Id, to.Inputs[0].Id)));
    }
}
