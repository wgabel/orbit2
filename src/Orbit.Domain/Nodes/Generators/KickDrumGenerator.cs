using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Domain.Nodes.Generators;

/// <summary>One-shot native kick instrument; controls are sampled at the strike.</summary>
public sealed class KickDrumGenerator : SignalNode, IGenerator
{
    public const string NodeType = "generator.kick-drum";
    private static readonly ParameterDefinition[] Definitions =
    [
        new("power", "Power", .7, 0, 1, ParameterUnit.Normalized, ParameterScale.Linear, true, ParameterSmoothing.None),
        new("size", "Size", .5, 0, 1, ParameterUnit.Normalized, ParameterScale.Linear, true, ParameterSmoothing.None),
        new("damping", "Damping", .45, 0, 1, ParameterUnit.Normalized, ParameterScale.Linear, true, ParameterSmoothing.None)
    ];

    public KickDrumGenerator(Guid id) : this(id, Definitions.Select(d => new Parameter(Guid.NewGuid(), d, Guid.NewGuid())).ToArray()) { }
    private KickDrumGenerator(Guid id, Parameter[] parameters) : base(id, NodeType, "Kick Drum", parameters,
        [new PortDefinition(Guid.NewGuid(), "trigger-in", "Trigger", PortDirection.Input, SignalType.Trigger),
         .. parameters.Select(p => new PortDefinition(p.ModulationPortId!.Value, p.Definition.Key + "-modulation-in", p.Definition.Name,
             PortDirection.Input, SignalType.Modulation, FanIn: FanInPolicy.Sum))],
        [new PortDefinition(Guid.NewGuid(), "audio-out", "Audio", PortDirection.Output, SignalType.Audio)]) { }
}
