using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Orbit.Application.Graphs;
using Orbit.Application.Graphs.Commands;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Sessions;
using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Persistence;
using Orbit.Application.Models;
using Orbit.Audio.Compilation;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Outputs;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Timing;
using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

/// <summary>Developer-only saved-patch export for the bounded native sample experiment.</summary>
internal static class SavedPatchProbe
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);
    private const int MaxPatchBytes = 8 * 1024 * 1024;

    private static string Hash(byte[] bytes) => Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    internal sealed record TapRequest(Guid GraphId, Guid NodeId, Guid PortId, PortDirection Direction);

    internal static TapRequest ParseTap(string graph, string node, string port, string direction) =>
        new(Guid.Parse(graph), Guid.Parse(node), Guid.Parse(port),
            direction.ToLowerInvariant() switch
            {
                "input" => PortDirection.Input,
                "output" => PortDirection.Output,
                _ => throw new ArgumentException("Tap direction must be input or output.")
            });

    internal static void Export(string patchPath, string manifestPath, TapRequest? tap = null) =>
        ExportCore(patchPath, manifestPath, fixture: false, tap);

    private static void ExportCore(string patchPath, string manifestPath, bool fixture, TapRequest? tap = null)
    {
        var exportStart = Stopwatch.GetTimestamp();
        if (new FileInfo(patchPath).Length > MaxPatchBytes)
            throw new ArgumentException("Patch exceeds the experimental 8 MiB input limit.");
        var bytes = File.ReadAllBytes(patchPath);
        if (bytes.Length > MaxPatchBytes)
            throw new ArgumentException("Patch exceeds the experimental 8 MiB input limit.");
        using var reader = new StreamReader(new MemoryStream(bytes), Encoding.UTF8, true);
        var serializer = new PatchDocumentSerializer();
        var document = serializer.Deserialize(reader.ReadToEnd());
        using var session = serializer.Restore(document, BuiltInNodes.CreateEditorRegistry());
        var restoreMs = Stopwatch.GetElapsedTime(exportStart).TotalMilliseconds;
        var compileStart = Stopwatch.GetTimestamp();
        var program = Compile(session.Snapshot, tap is not null);
        var nativeCompileMs = Stopwatch.GetElapsedTime(compileStart).TotalMilliseconds;
        var phase = program.TransportInputNames;
        if (phase.Count != program.TransportInputChannels || phase.Count > 2 ||
            (phase.Count >= 1 && phase[0] != "orbit_beat") ||
            (phase.Count == 2 && phase[1] != "orbit_reset"))
            throw new NotSupportedException("Unknown native transport input layout.");
        if (program.RhythmicInputs.Any(input => !input.IsPitch || input.IsNote ||
                input.Pattern is not { Loop: true } || input.InitialAction != 0))
            throw new NotSupportedException("Only saved looping Note Sequencer action lanes are supported.");
        object? selectedTap = null;
        if (tap is not null)
        {
            var address = new SignalObservationAddress(program.GraphId, tap.GraphId, tap.NodeId, tap.PortId, tap.Direction);
            if (!program.SignalTaps.ObservationIds.TryGetValue(address, out var selector))
                throw new NotSupportedException("Requested tap is not reachable in the native graph.");
            if (selector == 0)
                throw new NotSupportedException("Requested tap aliases the master; use the master capture instead.");
            var selectors = program.SignalTaps.SelectorCount;
            var token = (long)selectors + 1 + selector;
            if (selectors < selector || token > 16777215 || program.SignalTaps.ChannelCount != 2)
                throw new NotSupportedException("Requested tap exceeds the native selector contract.");
            var node = session.Snapshot.GetGraph(tap.GraphId).GetNode(tap.NodeId);
            var port = (tap.Direction == PortDirection.Input ? node.Inputs : node.Outputs).Single(p => p.Id == tap.PortId);
            selectedTap = new
            {
                tap.GraphId, tap.NodeId, tap.PortId, direction = tap.Direction.ToString(),
                signalType = port.SignalType.ToString(),
                channel = 1, selectorId = selector, selectorCount = selectors, selectionToken = token
            };
        }
        else if (program.SignalTaps.ChannelCount != 1)
            throw new InvalidOperationException("Expected a single native master output.");

        using var process = Process.GetCurrentProcess();
        var manifest = new
        {
            schemaVersion = 2,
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
            program.TransportInputNames,
            program.RhythmicInputs,
            tap = selectedTap,
            outputChannels = program.SignalTaps.ChannelCount,
            outputPlacement = "preEnvelopeMaster",
            nativeExportMetrics = new
            {
                readAndRestoreMs = restoreMs,
                graphCompileMs = nativeCompileMs,
                throughManifestPreparationMs = Stopwatch.GetElapsedTime(exportStart).TotalMilliseconds,
                peakWorkingSetBeforeSerializationBytes = process.PeakWorkingSet64
            }
        };
        // The user command never overwrites an input or prior result. Only the
        // fixed developer test fixture producer may refresh its own artifacts.
        using var output = new FileStream(manifestPath, fixture ? FileMode.Create : FileMode.CreateNew);
        JsonSerializer.Serialize(output, manifest, JsonOptions);
    }

    private static FaustGraphProgram Compile(GraphSnapshot graph, bool observe = false) =>
        FaustGraphCompiler.CreateBuiltIn().Compile(graph.WithEffectiveMacroBaseValues(),
            auxiliaryChannels: observe ? 1 : 0, dynamicTaps: observe, enableMacroModulation: true);

    internal static void WriteFixtures(string directory)
    {
        Write("sine", 120, false);
        Write("notes", 96, true);
        Write("pruned", 96, true);
        Write("free", 96, true);
        Write("context", 96, true);
        Write("phase", 96, false);
        Write("clock", 96, false);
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
            Set(voice, "amplitude", notes || name == "clock" ? 0 : .2);
            TapRequest? tap = null;
            if (name != "context") Wire(voice, "signal-out", master, "audio-in");
            if (name == "phase")
            {
                Set(voice, "timing", (int)OscillatorTimingMode.Synchronized);
                Set(voice, "division", (int)MusicalDivision.QuarterNote);
            }
            if (name == "clock")
            {
                var clock = Add(ClockGenerator.NodeType);
                Set(clock, "division", (int)MusicalDivision.EighthNote);
                var envelope = Add(EnvelopeGenerator.NodeType);
                Set(envelope, EnvelopeGenerator.TriggerSourceKey, 1);
                Set(envelope, EnvelopeGenerator.AttackKey, 5);
                Set(envelope, EnvelopeGenerator.DecayKey, 80);
                Wire(clock, "clock-out", envelope, EnvelopeGenerator.EventTriggerPortKey);
                Wire(envelope, "envelope-out", voice, "amplitude-modulation-in", .2);
                tap = new(root, clock.Id, clock.Outputs.Single(p => p.Key == "clock-out").Id, PortDirection.Output);
            }
            if (notes)
            {
                var score = Add(NoteSequencerGenerator.NodeType);
                Set(score, NoteSequencerGenerator.LoopKey, 1);
                Set(score, NoteSequencerGenerator.ArticulationKey, 1);
                Set(score, NoteSequencerGenerator.CountKey, 4);
                Set(score, NoteSequencerGenerator.DivisionKey, 2);
                if (name == "free")
                {
                    Set(score, NoteSequencerGenerator.TimingKey, 1);
                    Set(score, NoteSequencerGenerator.SecondsKey, .2);
                }
                Set(score, NoteSequencerGenerator.ReferenceKey, 69);
                Set(score, NoteSequencerGenerator.GateLengthKey, .5);
                Set(score, NoteSequencerGenerator.StepKey(0), 70);
                Set(score, NoteSequencerGenerator.StepKey(1), 129);
                Set(score, NoteSequencerGenerator.StepKey(2), 82);
                Set(score, NoteSequencerGenerator.StepKey(3), 0);
                Set(score, NoteSequencerGenerator.StepTimingOffsetKey(2), -.2);
                Set(voice, OscillatorGenerator.PitchTrackingKey, 1);
                Wire(score, "pitch-out", voice, OscillatorGenerator.PitchPortKey);
                if (name == "pruned")
                {
                    // The native graph declares velocity but only consumes pitch
                    // and trigger, so Faust may remove the unused velocity slider.
                    var envelope = Add(EnvelopeGenerator.NodeType);
                    Set(envelope, EnvelopeGenerator.TriggerSourceKey, 1);
                    Set(envelope, EnvelopeGenerator.AttackKey, 5);
                    Set(envelope, EnvelopeGenerator.DecayKey, 80);
                    Wire(score, "trigger-out", envelope, EnvelopeGenerator.EventTriggerPortKey);
                    Wire(envelope, "envelope-out", voice, "amplitude-modulation-in", .2);
                }
                else
                    Wire(score, "velocity-out", voice, "amplitude-modulation-in", .2);
            }
            if (name == "context")
            {
                var delay = Add(DelayProcessor.NodeType);
                Set(delay, "timing", (int)DelayTimingMode.Synchronized);
                Set(delay, "division", (int)MusicalDivision.EighthNote);
                Set(delay, "mix", 1);
                Set(delay, "feedback", .4);
                Wire(voice, "signal-out", delay, "audio-in");
                Wire(delay, "audio-out", master, "audio-in");
                session.Execute(new GroupNodesCommand(root, [voice.Id, delay.Id], "Voice and echo", session.Snapshot.Revision));
                var child = session.Snapshot.Nodes.Single(n => n.Composite is not null).Composite!.Graph;
                var innerVoice = child.Nodes.Single(n => n.TypeKey == OscillatorGenerator.NodeType);
                tap = new(child.Id, innerVoice.Id, innerVoice.Outputs.Single(p => p.Key == "signal-out").Id, PortDirection.Output);
            }
            var serializer = new PatchDocumentSerializer();
            var patchPath = Path.Combine(directory, $"saved-probe-{name}.orbit2.json");
            var manifestPath = Path.Combine(directory, $"saved-probe-{name}.json");
            File.WriteAllText(patchPath, serializer.Serialize(serializer.Capture(session, bpm, root, [])));
            ExportCore(patchPath, manifestPath, fixture: true);
            if (tap is not null)
                ExportCore(patchPath, Path.Combine(directory, $"saved-probe-{name}-tap.json"), fixture: true, tap);
            if (name == "sine")
            {
                var invalidPath = Path.Combine(directory, "saved-probe-unreachable.json");
                bool rejected = false;
                try
                {
                    ExportCore(patchPath, invalidPath, fixture: false,
                        new(root, Guid.NewGuid(), Guid.NewGuid(), PortDirection.Output));
                }
                catch (NotSupportedException ex) when (ex.Message.Contains("not reachable", StringComparison.Ordinal))
                {
                    rejected = true;
                }
                if (!rejected || File.Exists(invalidPath))
                    throw new InvalidOperationException("Unreachable tap must fail without creating output.");
            }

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
