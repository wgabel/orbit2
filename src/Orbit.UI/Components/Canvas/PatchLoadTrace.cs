using System.Diagnostics;

namespace Orbit.UI.Components.Canvas;

/// <summary>One bounded, monotonic timing report for an explicit patch open/import.
/// No polling, audio instrumentation, persisted state or patch contents.</summary>
public sealed class PatchLoadTrace
{
    private readonly List<string> stages = [];
    private long previous = Stopwatch.GetTimestamp();

    internal void Mark(string stage)
    {
        var now = Stopwatch.GetTimestamp();
        stages.Add(FormattableString.Invariant($"{stage}={Stopwatch.GetElapsedTime(previous, now).TotalMilliseconds:F3}"));
        previous = now;
    }

    internal string Report() => string.Join(";", stages);
}
