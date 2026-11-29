using System.Text.Json;
using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Models;
using Orbit.Audio.Analysis;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;

/// <summary>One actual compiled eight-slot EQ graph exercises all modes without compiling a factory per case.</summary>
internal static class MultibandEqFixtures
{
    private sealed record Band(int Number, MultibandEqMode Mode, double Center, double Q, double Gain);
    private static readonly Band[] Bands =
    [
        new(1, MultibandEqMode.Bell, 1000, 1, 6),
        new(2, MultibandEqMode.LowShelf, 1000, .707, 12),
        new(3, MultibandEqMode.HighShelf, 1000, .707, 12),
        new(4, MultibandEqMode.LowCut, 250, .707, 0),
        new(5, MultibandEqMode.HighCut, 4000, .707, 0),
        new(6, MultibandEqMode.Notch, 1000, 2, 0),
        new(7, MultibandEqMode.Bell, 2500, 1, -3),
        new(8, MultibandEqMode.HighShelf, 2000, .707, -6)
    ];

    public static void Write(string directory)
    {
        using var session = new PatchSession(BuiltInNodes.CreateRegistry());
        var root = session.GraphId;
        var carrier = Add(OscillatorGenerator.NodeType);
        var eq = Add(MultibandEqProcessor.NodeType);
        var master = Add(MasterOutput.NodeType);
        Set(carrier, "amplitude", .015);
        Wire(carrier, eq, "audio-in", 1);
        Wire(eq, master, "audio-in", 1);
        foreach (var band in Bands)
        {
            string Key(string name) => MultibandEqProcessor.BandKey(band.Number, name);
            Set(eq, Key("mode"), (int)band.Mode);
            Set(eq, Key("frequency"), band.Center);
            Set(eq, Key("q"), band.Q);
            Set(eq, Key("gain"), band.Gain);
        }

        var program = FaustGraphCompiler.CreateBuiltIn().Compile(session.Snapshot);
        var tones = new[] { 100d, 1000d, 8000d };
        var cases = new List<object>();
        foreach (var band in Bands)
        {
            AddCase($"{band.Mode}-{band.Number}", [band.Number], 1);
            if (MultibandEqProcessor.UsesGain(band.Mode))
                AddCase($"{band.Mode}-{band.Number}-opposite", [band.Number], -1);
        }
        AddCase("all-eight", Bands.Select(band => band.Number).ToArray(), 1);
        // Exercise the same live base-control manifest used by the editor,
        // without allocating a modulation source or another DSP factory.
        var liveEdits = new Dictionary<string, double>();
        foreach (var band in Bands)
        {
            string Key(string name) => MultibandEqProcessor.BandKey(band.Number, name);
            liveEdits[Name(eq, Key("frequency"))] = band.Center * .8;
            liveEdits[Name(eq, Key("q"))] = band.Q * 1.25;
            if (MultibandEqProcessor.UsesGain(band.Mode))
                liveEdits[Name(eq, Key("gain"))] = -band.Gain;
        }
        File.WriteAllText(Path.Combine(directory, "multiband-eq.json"), JsonSerializer.Serialize(new
        {
            source = program.Source, values = program.InitialControlValues(), tones,
            carrier = Name(carrier, "frequency"), liveEdits,
            firstGain = Name(eq, MultibandEqProcessor.BandKey(1, "gain")),
            enables = Bands.Select(band => Name(eq, MultibandEqProcessor.BandKey(band.Number, "enabled"))).ToArray(),
            cases
        }));

        void AddCase(string name, int[] active, double gainSign)
        {
            var overrides = new Dictionary<string, double>();
            foreach (var band in Bands)
            {
                string Key(string parameter) => MultibandEqProcessor.BandKey(band.Number, parameter);
                overrides[Name(eq, Key("enabled"))] = active.Contains(band.Number) ? 1 : 0;
                if (MultibandEqProcessor.UsesGain(band.Mode))
                    overrides[Name(eq, Key("gain"))] = band.Gain * gainSign;
            }
            var predictions = new[] { 44100, 48000 }.Select(rate => new
            {
                rate,
                magnitudes = tones.Select(tone => Bands.Where(band => active.Contains(band.Number))
                    .Aggregate(1d, (product, band) => product * StateVariableResponse.Magnitude(
                        ProcessorResponseParameters.EqBand(band.Mode, band.Center, band.Q, band.Gain * gainSign, 1),
                        rate, tone))).ToArray()
            }).ToArray();
            cases.Add(new { name, overrides, predictions });
        }

        GraphNodeSnapshot Add(string type) => session.Execute(new AddNodeCommand(root, type))
            .ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
        ParameterAddress Address(GraphNodeSnapshot node, string key) =>
            new(node.Id, node.Parameters.Single(p => p.Definition.Key == key).Id);
        void Set(GraphNodeSnapshot node, string key, double value) =>
            session.Execute(new SetParameterValueCommand(root, Address(node, key), value));
        string Name(GraphNodeSnapshot node, string key) =>
            program.Controls.Single(control => control.Address == Address(node, key)).Name;
        void Wire(GraphNodeSnapshot source, GraphNodeSnapshot target, string key, double amount) =>
            session.Execute(new ConnectNodesCommand(root, new(source.Id, source.Outputs.Single().Id),
                new(target.Id, target.Inputs.Single(p => p.Key == key).Id), amount));
    }
}
