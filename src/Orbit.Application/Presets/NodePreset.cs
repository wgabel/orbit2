using System.Collections.ObjectModel;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Processors;

namespace Orbit.Application.Presets;

/// <summary>A versioned, independent configuration of a single registered node type.</summary>
public sealed class NodePreset
{
    public const int CurrentVersion = 1;
    public const string CustomGroup = "Custom";

    public NodePreset(int schemaVersion, string id, string nodeType, string name, string group,
        string? description, IReadOnlyDictionary<string, double> parameters)
    {
        if (schemaVersion != CurrentVersion)
            throw new NotSupportedException($"Unsupported node preset schema {schemaVersion}.");
        ValidateText(id, nameof(id));
        ValidateText(nodeType, nameof(nodeType));
        ValidateText(name, nameof(name));
        ValidateText(group, nameof(group));
        if (description is not null) ValidateText(description, nameof(description));
        ArgumentNullException.ThrowIfNull(parameters);
        if (parameters.Any(pair => string.IsNullOrWhiteSpace(pair.Key) || !double.IsFinite(pair.Value)))
            throw new ArgumentException("Preset parameter keys and values must be valid and finite.", nameof(parameters));

        SchemaVersion = schemaVersion;
        Id = id;
        NodeType = nodeType;
        Name = name;
        Group = group;
        Description = description;
        var values = parameters.ToDictionary(pair => pair.Key, pair => pair.Value, StringComparer.Ordinal);
        // Schema-1 oscillator presets written before pulse width retain their original sound.
        if (nodeType == OscillatorGenerator.NodeType && values.Count == 6 &&
            new[] { "frequency", "amplitude", "phase", "waveform", "timing", "division" }.All(values.ContainsKey))
            values.Add(OscillatorGenerator.PulseWidthKey, OscillatorGenerator.DefaultPulseWidth);
        if (nodeType == OscillatorGenerator.NodeType && values.Count == 7 &&
            new[] { "frequency", "amplitude", "phase", "waveform", "timing", "division", OscillatorGenerator.PulseWidthKey }.All(values.ContainsKey))
        {
            values.Add(OscillatorGenerator.PitchTrackingKey, 0);
            values.Add(OscillatorGenerator.PitchKey, 0);
        }
        if (nodeType == EnvelopeGenerator.NodeType && values.Count == 4 &&
            new[] { EnvelopeGenerator.AttackKey, EnvelopeGenerator.DecayKey, EnvelopeGenerator.AttackCurveKey, EnvelopeGenerator.DecayCurveKey }.All(values.ContainsKey))
            values.Add(EnvelopeGenerator.TriggerSourceKey, 0);
        if (nodeType == EnvelopeGenerator.NodeType && values.Count == 5 && EnvelopeGenerator.LegacyAdParameterKeys.All(values.ContainsKey))
            foreach (var definition in EnvelopeGenerator.ModeExtensionDefinitions)
                values.Add(definition.Key, definition.DefaultValue);
        if (nodeType == NoteSequencerGenerator.NodeType && values.Count == 2 && values.ContainsKey(NoteSequencerGenerator.ReferenceKey) && values.ContainsKey(NoteSequencerGenerator.InitialPitchKey))
            foreach (var definition in NoteSequencerGenerator.PatternDefinitions)
                values.Add(definition.Key, definition.DefaultValue);
        // Schema-1 pitch patterns existed before note articulation. Add only the
        // three optional controls when all historical keys are present; reject
        // genuinely incomplete or malformed presets through the validator.
        if (nodeType == NoteSequencerGenerator.NodeType &&
            !values.ContainsKey(NoteSequencerGenerator.ArticulationKey) &&
            !values.ContainsKey(NoteSequencerGenerator.GateLengthKey) &&
            !values.ContainsKey(NoteSequencerGenerator.VelocityKey) &&
            NoteSequencerGenerator.PatternDefinitions.Where(definition => !NoteSequencerGenerator.IsStepGateLengthParameter(definition.Key) &&
                !NoteSequencerGenerator.IsStepVelocityParameter(definition.Key) &&
                !NoteSequencerGenerator.IsStepTimingOffsetParameter(definition.Key) && definition.Key is not
                (NoteSequencerGenerator.ArticulationKey or NoteSequencerGenerator.GateLengthKey or NoteSequencerGenerator.VelocityKey))
                .All(definition => values.ContainsKey(definition.Key)))
            foreach (var definition in NoteSequencerGenerator.PatternDefinitions.Where(definition => definition.Key is
                NoteSequencerGenerator.ArticulationKey or NoteSequencerGenerator.GateLengthKey or NoteSequencerGenerator.VelocityKey))
                values.Add(definition.Key, definition.DefaultValue);
        if (nodeType == NoteSequencerGenerator.NodeType)
        {
            var lengths = NoteSequencerGenerator.PatternDefinitions.Where(d => NoteSequencerGenerator.IsStepGateLengthParameter(d.Key)).ToArray();
            if (lengths.All(d => !values.ContainsKey(d.Key)))
                foreach (var length in lengths)
                    values.Add(length.Key, length.DefaultValue);
            var velocities = NoteSequencerGenerator.PatternDefinitions.Where(d => NoteSequencerGenerator.IsStepVelocityParameter(d.Key)).ToArray();
            if (velocities.All(d => !values.ContainsKey(d.Key)))
                foreach (var velocity in velocities)
                    values.Add(velocity.Key, velocity.DefaultValue);
            var offsets = NoteSequencerGenerator.PatternDefinitions.Where(d => NoteSequencerGenerator.IsStepTimingOffsetParameter(d.Key)).ToArray();
            if (offsets.All(d => !values.ContainsKey(d.Key)))
                foreach (var offset in offsets)
                    values.Add(offset.Key, offset.DefaultValue);
        }
        if (nodeType == MultibandEqProcessor.NodeType && MultibandEqProcessor.IsLegacyBellConfiguration(values.Keys))
            for (var band = 1; band <= MultibandEqProcessor.BandCount; band++)
                values.Add(MultibandEqProcessor.BandKey(band, "mode"), (int)MultibandEqMode.Bell);
        Parameters = new ReadOnlyDictionary<string, double>(values);
    }

    public int SchemaVersion { get; }
    public string Id { get; }
    public string NodeType { get; }
    public string Name { get; }
    public string Group { get; }
    public string? Description { get; }
    public IReadOnlyDictionary<string, double> Parameters { get; }

    private static void ValidateText(string value, string parameterName)
    {
        if (string.IsNullOrWhiteSpace(value) || value != value.Trim() || value.Any(char.IsControl))
            throw new ArgumentException("Preset metadata must be nonempty, trimmed and free of control characters.", parameterName);
    }
}
