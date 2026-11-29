namespace Orbit.Application.Graphs.Commands;

/// <summary>Commit one point creation, movement or removal atomically. Expected
/// values guard against an intervening preset, history operation or edit.</summary>
public sealed record SetMultibandEqBandCommand(Guid GraphId, Guid NodeId, int Band,
    double ExpectedEnabled, double ExpectedFrequency, double ExpectedGain,
    bool Enabled, double Frequency, double Gain) : IGraphCommand;
