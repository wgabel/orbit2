using System.Security.Cryptography;
using System.Text;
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
using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

/// <summary>Developer-only saved-patch export for the bounded native sample experiment.</summary>
internal static class SavedPatchProbe
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private const int MaxPatchBytes = 8 * 1024 * 1024;

    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    internal static void Export(string patchPath, string manifestPath) =>
        ExportCore(patchPath, manifestPath, fixture: false);

    private static void ExportCore(string patchPath, string manifestPath, bool fixture)
    {
        if (new FileInfo(patchPath).Length > MaxPatchBytes)
            throw new ArgumentException("Patch exceeds the experimental 8 MiB input limit.");
        var bytes = File.ReadAllBytes(patchPath);
        if (bytes.Length > MaxPatchBytes)
            throw new ArgumentException("Patch exceeds the experimental 8 MiB input limit.");
        using var reader = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, true);
        var serializer = new PatchDocumentSerializer();
        var document = serializer.Deserialize(reader.ReadToEnd());
        using var session = serializer.Restore(document, BuiltInNodes.CreateEditorRegistry());
        var program = Compile(session.Snapshot);
        if (program.TransportInputChannels != 0)
            throw new NotSupportedException("Transport phase/reset audio inputs are deferred to S4b2.");
        if (program.RhythmicInputs.Any(input => !input.IsPitch || input.IsNote ||
                input.Pattern is not { Loop: true } || input.InitialAction != 0))
            throw new NotSupportedException("Only saved looping Note Sequencer action lanes are supported.");
        if (program.SignalTaps.ChannelCount != 1)
            throw new InvalidOperationException("Expected a single native master output.");

        var manifest = new
        {
            schemaVersion = 1,
            patchId = document.PatchId,
            patchSchemaVersion = document.SchemaVersion,
            graphId = program.GraphId,
            patchSha256 = Hash(bytes),
            sourceSha256 = Hash(Encoding.UTF8.GetBytes(program.Source)),
            nativeRevision = Environment.GetEnvironmentVariable("ORBIT_REVISION")
                ?? Environment.GetEnvironmentVariable("GITHUB_SHA"),
            nativeAssemblyVersion = typeof(FaustGraphCompiler).Assembly.GetName().Version?.ToString(),
            beatsPerMinute = document.BeatsPerMinute,
            program.Source,
            values = program.InitialControlValues(),
            program.RequiresTransport,
            program.TransportInputChannels,
            program.RhythmicInputs,
            outputChannels = program.SignalTaps.ChannelCount,
            outputPlacement = "preEnvelopeMaster"
        };
        // The user command never overwrites an input or prior result. Only the
        // fixed developer test fixture producer may refresh its own artifacts.
        using var output = new FileStream(manifestPath, fixture ? FileMode.Create : FileMode.CreateNew);
        JsonSerializer.Serialize(output, manifest, JsonOptions);
    }

    private static FaustGraphProgram Compile(GraphSnapshot graph) =>
        FaustGraphCompiler.CreateBuiltIn().Compile(graph.WithEffectiveMacroBaseValues(),
            auxiliaryChannels: 0, enableMacroModulation: true);

    internal static void WriteFixtures(string directory)
    {
        Write("sine", 120, false);
        Write("notes", 96, true);
        return;

        void Write(string name, double bpm, bool notes)
        {
            using var session = new PatchSession(BuiltInNodes.CreateEditorRegistry());
            var root = session.GraphId;
            GraphNodeSnapshot Add(string type) =>
                session.Execute(new AddNodeCommand(root, type)).ChangeSet!.Events.OfType<NodeAdded>().Single().Node;
            void Set(GraphNodeSnapshot node, string key, double value) =>
                session.Execute(new SetParameterValueCommand(root,
                    new ParameterAddress(node.Id, node.Parameters.Single(p => p.Definition.Key == key).Id), value));
            void Wire(GraphNodeSnapshot from, string output, GraphNodeSnapshot to, string input, double amount = 1) =>
                session.Execute(new ConnectNodesCommand(root,
                    new PortAddress(from.Id, from.Outputs.Single(p => p.Key == output).Id),
                    new PortAddress(to.Id, to.Inputs.Single(p => p.Key == input).Id), amount));

            var voice = Add(OscillatorGenerator.NodeType);
            var master = Add(MasterOutput.NodeType);
            Set(voice, "frequency", 440);
            Set(voice, "amplitude", notes ? 0 : .2);
            Wire(voice, "signal-out", master, "audio-in");
            if (notes)
            {
                var score = Add(NoteSequencerGenerator.NodeType);
                Set(score, NoteSequencerGenerator.LoopKey, 1);
                Set(score, NoteSequencerGenerator.ArticulationKey, 1);
                Set(score, NoteSequencerGenerator.CountKey, 4);
                Set(score, NoteSequencerGenerator.DivisionKey, 2);
                Set(score, NoteSequencerGenerator.ReferenceKey, 69);
                Set(score, NoteSequencerGenerator.GateLengthKey, .5);
                Set(score, NoteSequencerGenerator.StepKey(0), 70);
                Set(score, NoteSequencerGenerator.StepKey(1), 129);
                Set(score, NoteSequencerGenerator.StepKey(2), 82);
                Set(score, NoteSequencerGenerator.StepKey(3), 0);
                Set(score, NoteSequencerGenerator.StepTimingOffsetKey(2), -.2);
                Set(voice, OscillatorGenerator.PitchTrackingKey, 1);
                Wire(score, "pitch-out", voice, OscillatorGenerator.PitchPortKey);
                Wire(score, "velocity-out", voice, "amplitude-modulation-in", .2);
            }
            var serializer = new PatchDocumentSerializer();
            var patchPath = Path.Combine(directory, $"saved-probe-{name}.orbit2.json");
            var manifestPath = Path.Combine(directory, $"saved-probe-{name}.json");
            File.WriteAllText(patchPath, serializer.Serialize(serializer.Capture(session, bpm, root, [])));
            ExportCore(patchPath, manifestPath, fixture: true);

            // Independently compile the original graph and compare the restored one.
            var original = Compile(session.Snapshot);
            using var exported = JsonDocument.Parse(File.ReadAllText(manifestPath));
            if (exported.RootElement.GetProperty("source").GetString() != original.Source ||
                exported.RootElement.GetProperty("patchSha256").GetString() != Hash(File.ReadAllBytes(patchPath)))
                throw new InvalidOperationException("Saved-patch restore changed compiler source or provenance.");
            var controls = exported.RootElement.GetProperty("values").Deserialize<Dictionary<string, double>>()!;
            if (controls.Count != original.InitialControlValues().Count ||
                original.InitialControlValues().Any(pair => !controls.TryGetValue(pair.Key, out var value) || value != pair.Value))
                throw new InvalidOperationException("Saved-patch restore changed initial control values.");
        }
    }
}
