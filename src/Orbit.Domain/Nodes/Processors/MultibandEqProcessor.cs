using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Domain.Nodes.Processors;

/// <summary>Eight independently enabled mono bell filters with stable band parameter and port keys.</summary>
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

    private static Parameter[] CreateParameters()
    {
        var parameters = new List<Parameter>(BandCount * 4);
        for (var band = 1; band <= BandCount; band++)
        {
            parameters.Add(new Parameter(Guid.NewGuid(), new ParameterDefinition(
                BandKey(band, "enabled"), $"Band {band} enabled", 0, 0, 1,
                ParameterUnit.Normalized, ParameterScale.Linear, false, ParameterSmoothing.Amplitude)));
            foreach (var template in new[] { ParametricEqProcessor.FrequencyDefinition,
                         ParametricEqProcessor.GainDefinition, ParametricEqProcessor.QualityDefinition })
            {
                var definition = template with { Key = BandKey(band, template.Key), Name = $"Band {band} {template.Name}" };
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
                    parameter.Definition.Name, PortDirection.Input, SignalType.Modulation, FanIn: FanInPolicy.Sum);
        }
    }
}
