using System.Diagnostics;

namespace Orbit.UI.Components.Canvas;

/// <summary>One bounded load report. Canvas timestamps overlap the managed
/// stages; they are not additive or compositor paint measurements.</summary>
public sealed class PatchLoadTrace
{
    private readonly List<string> stages = [];
    private readonly long started = Stopwatch.GetTimestamp();
    private long previous;
    private double? completedMs;
    private double? canvasStartedMs;
    private double? canvasFinishedMs;
    private Guid? canvasGraphId;
    private string source = "Unknown";
    private int nodes;
    private int connections;

    public PatchLoadTrace() => previous = started;

    internal void Identify(string operation, Guid graphId, int nodeCount, int connectionCount)
    {
        source = operation;
        canvasGraphId = graphId;
        nodes = nodeCount;
        connections = connectionCount;
    }

    internal void SetCanvasCounts(int nodeCount, int connectionCount)
    {
        nodes = nodeCount;
        connections = connectionCount;
    }

    internal bool TryBeginCanvas(Guid graphId)
    {
        if (canvasGraphId != graphId || canvasStartedMs.HasValue) return false;
        canvasStartedMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
        return true;
    }

    internal void FinishCanvas()
    {
        if (canvasStartedMs.HasValue && !canvasFinishedMs.HasValue)
            canvasFinishedMs = Stopwatch.GetElapsedTime(started).TotalMilliseconds;
    }

    internal void Mark(string stage)
    {
        var now = Stopwatch.GetTimestamp();
        stages.Add(FormattableString.Invariant($"{stage}={Stopwatch.GetElapsedTime(previous, now).TotalMilliseconds:F3}"));
        previous = now;
        if (stage == "completion") completedMs = Stopwatch.GetElapsedTime(started, now).TotalMilliseconds;
    }

    internal string Report() => string.Join(";", stages);

    internal string Describe()
    {
        static string Time(double? value) => value.HasValue
            ? FormattableString.Invariant($"{value.Value:F3} ms") : "Not measured";
        return string.Join("\n", new[]
        {
            "Orbit 2 patch load report",
            $"Build: {BrowserBuild.Description}",
            $"Operation: {source}",
            $"Active canvas: {nodes} nodes, {connections} connections",
            $"Managed completion: {Time(completedMs)}",
            $"First canvas render entered: {Time(canvasStartedMs)}",
            $"Initial canvas setup finished: {Time(canvasFinishedMs)}",
            $"Initial canvas setup duration: {Time(canvasFinishedMs - canvasStartedMs)}",
            "Canvas timestamps are elapsed from load start, not exact paint/input readiness.",
            "Managed stages (ms):"
        }.Concat(stages));
    }
}
