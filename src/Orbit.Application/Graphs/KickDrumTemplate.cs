using Orbit.Domain.Nodes;
using Orbit.Domain.Nodes.Composites;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Application.Graphs;

/// <summary>Editable close- and room-microphone inspired drum using enveloped noise excitation.</summary>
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

        // Near field: one short falling sine with a noise-excited beater transient.
        // Noise is phase-modulation only, never mixed as a separate audible layer.
        var near = Carrier(85, 38, 290, 75, 1, 3, 1.7);
        var pitch = Envelope(1, 30, 3);
        sizeBindings.Add(Bind(pitch, EnvelopeGenerator.DecayKey, 18, 38));
        Wire(pitch, near, "frequency-modulation-in", 170);
        Excite(near, 10, 3, 175, 2.5);
        var head = Eq(near, 80, 2, 3);
        sizeBindings.Add(Bind(head, "frequency", 80, 60));
        var nearMid = Eq(head, 420, -5, 0.9);
        var nearMic = Eq(nearMid, 3500, 5, 0.8);
        Level(nearMic, 0.42);

        // Far field: longer, noisy membrane resonance in the 100–200 Hz region.
        // A quieter, delayed, high-passed room perspective adds weight without
        // competing with the close-mic sub impulse.
        var far = Carrier(200, 100, 330, 100, 3, 3, 1.7);
        Excite(far, 95, 25, 155, 1.5);
        var air = Add(new FilterProcessor(Guid.NewGuid()));
        Set(air, "mode", (int)FilterMode.HighPass);
        Set(air, "cutoff", 75);
        Set(air, "resonance", 0.707);
        Wire(far, air, "audio-in");
        var room = Eq(air, 200, 2, 1.2);
        sizeBindings.Add(Bind(room, "frequency", 200, 100));
        var roomMid = Eq(room, 700, -3, 0.9);
        var distance = Add(new DelayProcessor(Guid.NewGuid()));
        Set(distance, "time", 0.01);
        Set(distance, "feedback", 0);
        Set(distance, "mix", 1);
        Wire(roomMid, distance, "audio-in");
        Level(distance, 0.23);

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

        OscillatorGenerator Carrier(double smallHz, double largeHz, double longMs, double shortMs,
            double attackMs, double smallCurve, double largeCurve)
        {
            var voice = Add(new OscillatorGenerator(Guid.NewGuid()));
            Set(voice, "waveform", (int)OscillatorWaveform.Sine);
            Set(voice, "amplitude", 0);
            Set(voice, "phase", 180);
            var amplitude = Envelope(attackMs, longMs, smallCurve);
            Wire(amplitude, voice, "amplitude-modulation-in");
            sizeBindings.Add(Bind(voice, "frequency", smallHz, largeHz));
            sizeBindings.Add(Bind(amplitude, EnvelopeGenerator.DecayCurveKey, smallCurve, largeCurve));
            dampingBindings.Add(Bind(amplitude, EnvelopeGenerator.DecayKey, longMs, shortMs));
            return voice;
        }

        void Excite(OscillatorGenerator carrier, double longMs, double shortMs, double depthDegrees, double curve)
        {
            var noise = Add(new NoiseGenerator(Guid.NewGuid()));
            Set(noise, "amplitude", 0);
            var envelope = Envelope(1, longMs, curve);
            Wire(envelope, noise, "amplitude-modulation-in");
            dampingBindings.Add(Bind(envelope, EnvelopeGenerator.DecayKey, longMs, shortMs));
            var excitation = Add(new GainProcessor(Guid.NewGuid()));
            Set(excitation, "gain", 0);
            Wire(noise, excitation, "audio-in");
            Wire(strike, excitation, "gain-modulation-in");
            // Centered phase modulation keeps bipolar noise within 0–360 degrees.
            Wire(excitation, carrier, "phase-modulation-in", depthDegrees);
        }

        ParametricEqProcessor Eq(ISignalNode source, double frequency, double gain, double q)
        {
            var eq = Add(new ParametricEqProcessor(Guid.NewGuid()));
            Set(eq, "frequency", frequency);
            Set(eq, "gain", gain);
            Set(eq, "q", q);
            Wire(source, eq, "audio-in");
            return eq;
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
