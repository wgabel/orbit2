using Orbit.Domain.Nodes.Processors;

namespace Orbit.Audio.Compilation.Emitters;

/// <summary>Serial cascade reusing the shared state-variable filter core.</summary>
public sealed class MultibandEqFaustEmitter : IFaustNodeEmitter
{
    public string TypeKey => MultibandEqProcessor.NodeType;

    public string Emit(FaustNodeContext context)
    {
        var input = context.Input("audio-in");
        var stages = new List<string>(MultibandEqProcessor.BandCount);
        for (var band = 1; band <= MultibandEqProcessor.BandCount; band++)
        {
            string Key(string parameter) => MultibandEqProcessor.BandKey(band, parameter);
            var frequency = context.Parameter(Key("frequency"), FaustStateVariableFilter.MaximumCutoff);
            var mode = (MultibandEqMode)context.ConstantParameter(Key("mode"));
            var gain = MultibandEqProcessor.UsesGain(mode) ? context.Parameter(Key("gain")) : "0.0";
            var quality = context.Parameter(Key("q"));
            // Gate the effective gain after modulation; zero gain is exactly unity.
            // Smoothing the enable control avoids an instantaneous gain jump.
            var enabled = context.Parameter(Key("enabled"), initializeAtTarget: true);
            var stage = FormattableString.Invariant($"eq_band_{band}");
            stages.Add($"{stage} = {FaustStateVariableFilter.EmitEqBand(mode, input, frequency, gain, quality, enabled)};");
            input = stage;
        }
        return $"({input} with {{ {string.Join("\n", stages)} }})";
    }
}
