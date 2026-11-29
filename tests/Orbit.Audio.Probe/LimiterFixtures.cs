using System.Text.Json;
using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;

internal static class LimiterFixtures
{
    public static void Write(string directory)
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var root = session.GraphId;
        var carrier = Add(OscillatorGenerator.NodeType);
        var limiter = Add(LimiterProcessor.NodeType);
        var master = Add(MasterOutput.NodeType);
        session.Execute(new SetParameterValueCommand(root, Address(carrier, "frequency"), 440));
        session.Execute(new SetParameterValueCommand(root, Address(carrier, "amplitude"), .05));
        // Amplify before the limiter to exercise peaks well above full scale.
        session.Execute(new ConnectNodesCommand(root, new(carrier.Id, carrier.Outputs.Single().Id),
            new(limiter.Id, limiter.Inputs.Single().Id), 4));
        session.Execute(new ConnectNodesCommand(root, new(limiter.Id, limiter.Outputs.Single().Id),
            new(master.Id, master.Inputs.Single().Id), 1));
        var program = FaustGraphCompiler.CreateBuiltIn().Compile(session.Snapshot);
        File.WriteAllText(Path.Combine(directory, "limiter.json"), JsonSerializer.Serialize(new
        {
            source = program.Source, values = program.InitialControlValues(),
            amplitude = Name(carrier, "amplitude"), ceiling = Name(limiter, "ceiling"),
            release = Name(limiter, "release"),
            bypass = program.AuditionControls.Single(c => c.NodeId == limiter.Id && c.Kind == NodeAuditionKind.Bypass).Name
        }));

        GraphNodeSnapshot Add(string type) => session.Execute(new AddNodeCommand(root, type))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        ParameterAddress Address(GraphNodeSnapshot node, string key) =>
            new(node.Id, node.Parameters.Single(p => p.Definition.Key == key).Id);
        string Name(GraphNodeSnapshot node, string key) =>
            program.Controls.Single(c => c.Address == Address(node, key)).Name;
    }
}
