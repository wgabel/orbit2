namespace Orbit.Application.Graphs.Commands;

/// <summary>Move an already enabled point without changing its enable level, Q or ports.
/// Continuations are accepted only while the matching history gesture is pending.</summary>
public sealed record MoveMultibandEqBandCommand(Guid GraphId, Guid NodeId, int Band,
    double ExpectedEnabled, double ExpectedFrequency, double ExpectedGain,
    double Frequency, double Gain, bool Continuation = false) : IGraphCommand;
