using Orbit.Domain.Nodes.Processors;

namespace Orbit.Audio.Compilation.Emitters;

/// <summary>Serial cascade reusing the single-band state-variable bell algorithm.</summary>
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
            var gain = context.Parameter(Key("gain"));
            var quality = context.Parameter(Key("q"));
            // Gate the effective gain after modulation; zero gain is exactly unity.
            // Smoothing the enable control avoids an instantaneous gain jump.
            var enabled = context.Parameter(Key("enabled"), initializeAtTarget: true);
            var stage = FormattableString.Invariant($"eq_band_{band}");
            stages.Add($"{stage} = {FaustStateVariableFilter.EmitPeak(input, frequency, $"({gain}) * ({enabled})", quality)};");
            input = stage;
        }
        return $"({input} with {{ {string.Join("\n", stages)} }})";
    }
}
