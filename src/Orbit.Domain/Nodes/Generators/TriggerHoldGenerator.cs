using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Domain.Nodes.Generators;

/// <summary>Capture a normalized value on each typed trigger; retain it until the next trigger.</summary>
public sealed class TriggerHoldGenerator : SignalNode, IGenerator
{
    public const string NodeType = "generator.trigger-hold";
    public const string ValueKey = "value";
    public const string TriggerKey = "trigger-in";

    public TriggerHoldGenerator(Guid id) : this(id, Guid.NewGuid()) { }

    private TriggerHoldGenerator(Guid id, Guid modulationPortId) : base(id, NodeType, "Trigger Hold",
        [new Parameter(Guid.NewGuid(), new ParameterDefinition(ValueKey, "Value", 0, 0, 1,
            ParameterUnit.Normalized, ParameterScale.Linear, true, ParameterSmoothing.None), modulationPortId)],
        [new PortDefinition(Guid.NewGuid(), TriggerKey, "Trigger", PortDirection.Input, SignalType.Trigger),
         new PortDefinition(modulationPortId, "value-modulation-in", "Value", PortDirection.Input,
            SignalType.Modulation, FanIn: FanInPolicy.Sum)],
        [new PortDefinition(Guid.NewGuid(), "held-out", "Held value", PortDirection.Output, SignalType.Modulation)]) { }
}
