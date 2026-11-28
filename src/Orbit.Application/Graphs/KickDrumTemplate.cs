using Orbit.Domain.Nodes;
using Orbit.Domain.Nodes.Composites;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Application.Graphs;

/// <summary>Editable five-layer one-shot drum candidate using ordinary nodes and macro mappings.</summary>
public static class KickDrumTemplate
{
    public const string PresetKey = "preset.percussion.kick";

    public static CompositeNode Create(Guid id)
    {
        var trigger = new ExposedPort(Guid.NewGuid(), "Trigger", SignalType.Trigger);
        var power = new ExposedPort(Guid.NewGuid(), "Power", SignalType.Modulation, FanIn: FanInPolicy.Sum);
        var size = new ExposedPort(Guid.NewGuid(), "Size", SignalType.Modulation, FanIn: FanInPolicy.Sum);
        var damping = new ExposedPort(Guid.NewGuid(), "Damping", SignalType.Modulation, FanIn: FanInPolicy.Sum);
        var output = new ExposedPort(Guid.NewGuid(), "Audio", SignalType.Audio);
        var drum = new CompositeNode(id, "Kick Drum", [trigger, power, size, damping], [output]);
        var graph = drum.InternalGraph;
        var mix = Add(new MixerProcessor(Guid.NewGuid()));
        var powerBindings = new List<CompositeMacroBinding>();
        var sizeBindings = new List<CompositeMacroBinding>();
        var dampingBindings = new List<CompositeMacroBinding>();

        // A clean low fundamental, a warmer body, a short falling punch,
        // and two separately filtered beater/shell noise bands.
        Tone(OscillatorWaveform.Sine, 85, 38, 45, 420, 95, 2, 0.42, 0.8);
        Tone(OscillatorWaveform.Triangle, 150, 65, 110, 230, 55, 2, 0.24, 1);
        Tone(OscillatorWaveform.Sine, 260, 100, 360, 75, 12, 1, 0.12, 1.4);
        Noise(4200, 1800, 6000, 14, 3, 0.065, 1.7);
        Noise(1000, 350, 1600, 95, 15, 0.055, 1.3);

        graph.Connect(new(mix.Id, mix.Outputs.Single().Id), new(drum.OutputRack.Id, output.Id));
        var macros = new[]
        {
            Macro("Power", 0.7, power, powerBindings),
            Macro("Size", 0.5, size, sizeBindings),
            Macro("Damping", 0.45, damping, dampingBindings)
        };
        // Leave sensible manual values behind if a user removes a macro.
        foreach (var macro in macros)
        foreach (var (target, value) in macro.ResolveBaseValues())
            graph.SetParameterValue(target, value);
        drum.ReplaceMacros(macros);
        return drum;

        void Tone(OscillatorWaveform waveform, double smallHz, double largeHz, double sweepHz,
            double longMs, double shortMs, double attackMs, double maxGain, double powerCurve)
        {
            var voice = Add(new OscillatorGenerator(Guid.NewGuid()));
            Set(voice, "waveform", (int)waveform);
            Set(voice, "amplitude", 0);
            var amplitude = Envelope(attackMs, longMs, 3);
            Wire(amplitude, voice, "amplitude-modulation-in");
            var pitch = Envelope(1, 35, 3);
            Wire(pitch, voice, "frequency-modulation-in", sweepHz);
            sizeBindings.Add(Bind(voice, "frequency", smallHz, largeHz));
            sizeBindings.Add(Bind(pitch, EnvelopeGenerator.DecayKey, 15, 55));
            // Higher force holds more of the initial pitch transient.
            powerBindings.Add(Bind(pitch, EnvelopeGenerator.DecayCurveKey, 6, 2));
            dampingBindings.Add(Bind(amplitude, EnvelopeGenerator.DecayKey, longMs, shortMs));
            Level(voice, maxGain, powerCurve);
        }

        void Noise(double centerHz, double softHz, double hardHz, double longMs, double shortMs,
            double maxGain, double powerCurve)
        {
            var noise = Add(new NoiseGenerator(Guid.NewGuid()));
            var filter = Add(new FilterProcessor(Guid.NewGuid()));
            Set(noise, "amplitude", 0);
            Set(filter, "mode", (int)FilterMode.BandPass);
            Set(filter, "cutoff", centerHz);
            Set(filter, "resonance", 0.707);
            var envelope = Envelope(1, longMs, 3);
            Wire(envelope, noise, "amplitude-modulation-in");
            Wire(noise, filter, "audio-in");
            powerBindings.Add(Bind(filter, "cutoff", softHz, hardHz));
            dampingBindings.Add(Bind(envelope, EnvelopeGenerator.DecayKey, longMs, shortMs));
            Level(filter, maxGain, powerCurve);
        }

        EnvelopeGenerator Envelope(double attackMs, double decayMs, double curve)
        {
            var node = Add(new EnvelopeGenerator(Guid.NewGuid()));
            Set(node, EnvelopeGenerator.ModeKey, (int)EnvelopeMode.Ad);
            Set(node, EnvelopeGenerator.TriggerSourceKey, 1);
            Set(node, EnvelopeGenerator.AttackKey, attackMs);
            Set(node, EnvelopeGenerator.DecayKey, decayMs);
            Set(node, EnvelopeGenerator.DecayCurveKey, curve);
            graph.Connect(new(drum.InputRack.Id, trigger.Id),
                new(node.Id, node.Inputs.Single(p => p.Key == EnvelopeGenerator.EventTriggerPortKey).Id));
            return node;
        }

        void Level(ISignalNode source, double maxGain, double curve)
        {
            // Gate the signal before independent level scaling so Power=0
            // silences even filter tails and never creates a sustained tone.
            var gain = Add(new GainProcessor(Guid.NewGuid()));
            Wire(source, gain, "audio-in");
            Wire(gain, mix, "audio-in");
            powerBindings.Add(Bind(gain, "gain", 0, maxGain, curve));
        }

        T Add<T>(T node) where T : ISignalNode { graph.AddNode(node); return node; }
        ParameterAddress Address(ISignalNode node, string key) =>
            new(node.Id, node.Parameters.Single(p => p.Definition.Key == key).Id);
        void Set(ISignalNode node, string key, double value) => graph.SetParameterValue(Address(node, key), value);
        CompositeMacroBinding Bind(ISignalNode node, string key, double low, double high, double exponent = 1) =>
            new(Address(node, key), low, high, exponent);
        CompositeMacroDefinition Macro(string name, double value, ExposedPort port, List<CompositeMacroBinding> bindings) =>
            new(Guid.NewGuid(), name, value, value, new CompositeMacroMapping(bindings), port.Id);
        void Wire(ISignalNode from, ISignalNode to, string key, double amount = 1) =>
            graph.Connect(new(from.Id, from.Outputs.Single().Id), new(to.Id, to.Inputs.Single(p => p.Key == key).Id), amount);
    }
}
