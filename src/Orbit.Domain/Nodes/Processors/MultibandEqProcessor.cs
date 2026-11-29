using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Domain.Nodes.Processors;

/// <summary>Eight independently enabled mono EQ filters with stable band parameter and port keys.</summary>
public sealed class MultibandEqProcessor : AudioEffectProcessor
{
    public const string NodeType = "processor.multiband-eq";
    public const int BandCount = 8;

    public MultibandEqProcessor(Guid id) : this(id, CreateParameters()) { }

    private MultibandEqProcessor(Guid id, Parameter[] parameters)
        : base(id, NodeType, "Multiband EQ", parameters, CreateInputs(parameters),
            [new PortDefinition(Guid.NewGuid(), "audio-out", "Audio", PortDirection.Output, SignalType.Audio)]) { }

    public static string BandKey(int band, string parameter)
    {
        if (band < 1 || band > BandCount) throw new ArgumentOutOfRangeException(nameof(band));
        return FormattableString.Invariant($"band-{band}-{parameter}");
    }

    private static readonly ParameterDefinition ModeDefinition = new(
        "mode", "Filter type", 0, 0, 5, ParameterUnit.Ratio, ParameterScale.Linear,
        CanModulate: false, Smoothing: ParameterSmoothing.None)
    {
        RequiresRecompile = true,
        Choices = Array.AsReadOnly(new ParameterChoice[]
        {
            new((int)MultibandEqMode.Bell, "Bell"),
            new((int)MultibandEqMode.LowShelf, "Low shelf"),
            new((int)MultibandEqMode.HighShelf, "High shelf"),
            new((int)MultibandEqMode.LowCut, "Low cut"),
            new((int)MultibandEqMode.HighCut, "High cut"),
            new((int)MultibandEqMode.Notch, "Notch")
        })
    };

    public static bool UsesGain(MultibandEqMode mode) =>
        mode is MultibandEqMode.Bell or MultibandEqMode.LowShelf or MultibandEqMode.HighShelf;

    /// <summary>Only the complete original eight-band parameter shape is eligible for migration.</summary>
    public static bool IsLegacyBellConfiguration(IEnumerable<string> keys)
    {
        var actual = keys.ToHashSet(StringComparer.Ordinal);
        return actual.Count == BandCount * 4 &&
            Enumerable.Range(1, BandCount).All(band =>
                new[] { "enabled", "frequency", "gain", "q" }.All(key => actual.Contains(BandKey(band, key))));
    }

    private static Parameter[] CreateParameters()
    {
        var parameters = new List<Parameter>(BandCount * 5);
        for (var band = 1; band <= BandCount; band++)
        {
            parameters.Add(new Parameter(Guid.NewGuid(), new ParameterDefinition(
                BandKey(band, "enabled"), $"Band {band} enabled", 0, 0, 1,
                ParameterUnit.Normalized, ParameterScale.Linear, false, ParameterSmoothing.Amplitude)));
            parameters.Add(new Parameter(Guid.NewGuid(), ModeDefinition with
            { Key = BandKey(band, "mode"), Name = $"Band {band} filter type" }));
            foreach (var template in new[] { ParametricEqProcessor.FrequencyDefinition,
                         ParametricEqProcessor.GainDefinition, ParametricEqProcessor.QualityDefinition })
            {
                var definition = template with
                {
                    Key = BandKey(band, template.Key), Name = $"Band {band} {template.Name}",
                    ActiveWhen = template.Key == "gain"
                        ? new ParameterActivation(BandKey(band, "mode"), (int)MultibandEqMode.Bell,
                            Or: new(BandKey(band, "mode"), (int)MultibandEqMode.LowShelf,
                                Or: new(BandKey(band, "mode"), (int)MultibandEqMode.HighShelf)))
                        : template.ActiveWhen
                };
                parameters.Add(new Parameter(Guid.NewGuid(), definition, Guid.NewGuid()));
            }
        }
        return parameters.ToArray();
    }

    private static IEnumerable<PortDefinition> CreateInputs(IEnumerable<Parameter> parameters)
    {
        yield return new PortDefinition(Guid.NewGuid(), "audio-in", "Audio", PortDirection.Input, SignalType.Audio);
        foreach (var parameter in parameters)
        {
            if (parameter.ModulationPortId is Guid id)
                yield return new PortDefinition(id, parameter.Definition.Key + "-modulation-in",
                    parameter.Definition.Name, PortDirection.Input, SignalType.Modulation, FanIn: FanInPolicy.Sum)
                { ActiveWhen = parameter.Definition.ActiveWhen };
        }
    }
}
