using Orbit.Domain.Parameters;
using Orbit.Domain.Ports;

namespace Orbit.Domain.Nodes.Processors;

/// <summary>Mono peak limiter with immediate attack, exponential release and no makeup gain.</summary>
public sealed class LimiterProcessor(Guid id) : AudioEffectProcessor(id, NodeType, "Limiter",
    [new Parameter(Guid.NewGuid(), new ParameterDefinition(
        "ceiling", "Ceiling", -1, -24, 0, ParameterUnit.Decibels, ParameterScale.Linear,
        CanModulate: false, Smoothing: ParameterSmoothing.None)),
     new Parameter(Guid.NewGuid(), new ParameterDefinition(
        "release", "Release", 80, 5, 1000, ParameterUnit.Milliseconds, ParameterScale.Linear,
        CanModulate: false, Smoothing: ParameterSmoothing.Decay))],
    [new PortDefinition(Guid.NewGuid(), "audio-in", "Audio", PortDirection.Input, SignalType.Audio)],
    [new PortDefinition(Guid.NewGuid(), "audio-out", "Audio", PortDirection.Output, SignalType.Audio)])
{
    public const string NodeType = "processor.limiter";
}
