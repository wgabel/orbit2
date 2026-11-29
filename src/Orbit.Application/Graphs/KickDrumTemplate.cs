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
        var strike = Add(new TriggerHoldGenerator(Guid.NewGuid()));
        graph.Connect(new(drum.InputRack.Id, trigger.Id),
            new(strike.Id, strike.Inputs.Single(p => p.Key == TriggerHoldGenerator.TriggerKey).Id));
        var powerBindings = new List<CompositeMacroBinding> { Bind(strike, TriggerHoldGenerator.ValueKey, 0, 1) };
        var sizeBindings = new List<CompositeMacroBinding>();
        var dampingBindings = new List<CompositeMacroBinding>();

        // A clean low fundamental, a warmer body, a short falling punch,
        // and two separately filtered beater/shell noise bands.
        Tone(OscillatorWaveform.Sine, 85, 38, 45, 420, 95, 2, 0.42);
        Tone(OscillatorWaveform.Triangle, 150, 65, 110, 230, 55, 2, 0.24);
        Tone(OscillatorWaveform.Sine, 260, 100, 360, 75, 12, 1, 0.12);
        Noise(1800, 6000, 14, 3, 0.065);
        Noise(350, 1600, 95, 15, 0.055);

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
            double longMs, double shortMs, double attackMs, double maxGain)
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
            Set(pitch, EnvelopeGenerator.DecayCurveKey, 6);
            Wire(strike, pitch, EnvelopeGenerator.DecayCurveKey + "-modulation-in", -4);
            dampingBindings.Add(Bind(amplitude, EnvelopeGenerator.DecayKey, longMs, shortMs));
            Level(voice, maxGain);
        }

        void Noise(double softHz, double hardHz, double longMs, double shortMs, double maxGain)
        {
            var noise = Add(new NoiseGenerator(Guid.NewGuid()));
            var filter = Add(new FilterProcessor(Guid.NewGuid()));
            Set(noise, "amplitude", 0);
            Set(filter, "mode", (int)FilterMode.BandPass);
            Set(filter, "cutoff", softHz);
            Set(filter, "resonance", 0.707);
            var envelope = Envelope(1, longMs, 3);
            Wire(envelope, noise, "amplitude-modulation-in");
            Wire(noise, filter, "audio-in");
            Wire(strike, filter, "cutoff-modulation-in", hardHz - softHz);
            dampingBindings.Add(Bind(envelope, EnvelopeGenerator.DecayKey, longMs, shortMs));
            Level(filter, maxGain);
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

        void Level(ISignalNode source, double maxGain)
        {
            // Gate the signal before independent level scaling so Power=0
            // silences even filter tails and never creates a sustained tone.
            var gain = Add(new GainProcessor(Guid.NewGuid()));
            Wire(source, gain, "audio-in");
            Wire(gain, mix, "audio-in");
            Set(gain, "gain", 0);
            Wire(strike, gain, "gain-modulation-in", maxGain);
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
