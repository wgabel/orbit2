using Orbit.Audio.Analysis;
using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Parameters;

namespace Orbit.Audio.Compilation.Emitters;

public sealed class TriggerHoldFaustEmitter : IFaustNodeEmitter
{
    public string TypeKey => TriggerHoldGenerator.NodeType;
    // The initial held value is zero, even when the input range excludes it.
    public ParameterRange? EstimateOutputRange(SignalRangeContext context) => new(0, 1);

    public string Emit(FaustNodeContext context)
    {
        var trigger = context.Input(TriggerHoldGenerator.TriggerKey);
        var value = context.Parameter(TriggerHoldGenerator.ValueKey);
        return $"((step ~ _) with {{ step(previous) = select2(({trigger}) > 0.5, previous, {value}); }})";
    }
}
