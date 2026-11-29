using Orbit.Audio.Analysis;
using Orbit.Domain.Nodes.Processors;
using Orbit.Domain.Parameters;

namespace Orbit.Audio.Compilation.Emitters;

public sealed class LimiterFaustEmitter : IFaustNodeEmitter
{
    public string TypeKey => LimiterProcessor.NodeType;

    public ParameterRange? EstimateOutputRange(SignalRangeContext context) => new ParameterRange(-1, 1);

    public string Emit(FaustNodeContext context)
    {
        var input = context.Input("audio-in");
        var ceiling = context.Parameter("ceiling");
        var release = context.Parameter("release", initializeAtTarget: true);
        // Store gain reduction (rather than gain) so zero-initialized feedback
        // is transparent until the first overload. The final clamp covers rounding.
        return $$"""
            max(-ceiling, min(ceiling, x * (1.0 - reduction))) with {
                x = {{input}};
                ceiling = pow(10.0, {{ceiling}} / 20.0);
                coefficient = exp(-1000.0 / ({{release}} * ma.SR));
                required = 1.0 - min(1.0, ceiling / max(abs(x), 1e-12));
                step(previous) = max(required, previous * coefficient);
                reduction = step ~ _;
            }
            """;
    }
}
