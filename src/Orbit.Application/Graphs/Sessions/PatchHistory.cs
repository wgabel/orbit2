using Orbit.Application.Graphs.Snapshots;
using Orbit.Application.Graphs.Events;
using Orbit.Application.Graphs.Commands;

namespace Orbit.Application.Graphs.Sessions;

/// <summary>Bounded stacks of immutable committed snapshots. No mutable graph or runtime is retained.</summary>
internal sealed class PatchHistory
{
    private const int Capacity = 100;
    private readonly List<Entry> undo = [];
    private readonly List<Entry> redo = [];
    private PendingGesture? pending;

    internal sealed record Entry(GraphSnapshot Before, GraphSnapshot After, Guid[] AffectedGraphs);
    private sealed record GestureTarget(Guid GraphId, Guid NodeId, Guid ControlId, bool IsMacro, int Band = 0);
    private readonly record struct GestureValue(double Primary, double Secondary = 0);
    private sealed record PendingGesture(Guid Id, GestureTarget Target, IGraphCommand RestoreCommand,
        GestureValue InitialValue, GestureValue FinalValue, Entry Entry)
    {
        public bool HasNetChange => InitialValue != FinalValue;
    }

    public bool CanUndo => pending?.HasNetChange == true || undo.Count != 0;
    public bool CanRedo => pending?.HasNetChange != true && redo.Count != 0;

    public void RecordParameterGesture(Guid id, GraphSnapshot before, GraphSnapshot after, ParameterChanged change) =>
        RecordGesture(id, before, after, new(change.GraphId, change.Address.NodeId, change.Address.ParameterId, false),
            new SetParameterValueCommand(change.GraphId, change.Address, change.PreviousValue),
            new(change.PreviousValue), new(change.CurrentValue));

    public void RecordMacroGesture(Guid id, GraphSnapshot before, GraphSnapshot after, CompositeMacroValueChanged change) =>
        RecordGesture(id, before, after, new(change.GraphId, change.NodeId, change.MacroId, true),
            new SetCompositeMacroValueCommand(change.GraphId, change.NodeId, change.MacroId, change.PreviousValue),
            new(change.PreviousValue), new(change.CurrentValue));

    private static GestureTarget EqTarget(MoveMultibandEqBandCommand command) =>
        new(command.GraphId, command.NodeId, Guid.Empty, false, command.Band);

    public bool IsEqGesturePending(Guid id, MoveMultibandEqBandCommand command) =>
        pending is { } gesture && gesture.Id == id && gesture.Target == EqTarget(command);

    public void RecordEqGesture(Guid id, GraphSnapshot before, GraphSnapshot after, MoveMultibandEqBandCommand command) =>
        RecordGesture(id, before, after, EqTarget(command),
            command with { ExpectedFrequency = command.Frequency, ExpectedGain = command.Gain,
                Frequency = command.ExpectedFrequency, Gain = command.ExpectedGain, Continuation = true },
            new(command.ExpectedFrequency, command.ExpectedGain), new(command.Frequency, command.Gain));

    private void RecordGesture(Guid id, GraphSnapshot before, GraphSnapshot after, GestureTarget target,
        IGraphCommand restoreCommand, GestureValue previousValue, GestureValue currentValue)
    {
        if (pending is { } previous && previous.Id == id && previous.Target == target)
        {
            // The rollback keeps the original pair but guards against the latest committed pair.
            var restore = previous.RestoreCommand is MoveMultibandEqBandCommand initial &&
                restoreCommand is MoveMultibandEqBandCommand latest
                ? initial with { ExpectedFrequency = latest.ExpectedFrequency, ExpectedGain = latest.ExpectedGain }
                : previous.RestoreCommand;
            pending = previous with { RestoreCommand = restore, FinalValue = currentValue, Entry = previous.Entry with { After = after } };
            return;
        }
        CompleteGesture();
        pending = new PendingGesture(id, target, restoreCommand, previousValue, currentValue,
            new Entry(before, after, [target.GraphId]));
    }

    public void CompleteGesture(Guid? id = null)
    {
        if (pending is not { } gesture || (id.HasValue && gesture.Id != id.Value)) return;
        pending = null;
        if (gesture.HasNetChange) Append(gesture.Entry);
    }

    public IGraphCommand? RestoreGesture(Guid id) => pending is { } gesture && gesture.Id == id
        ? gesture.RestoreCommand : null;

    public void Record(GraphSnapshot before, GraphSnapshot after, Guid[] affectedGraphs)
    {
        CompleteGesture();
        Append(new Entry(before, after, affectedGraphs));
    }

    private void Append(Entry entry)
    {
        undo.Add(entry);
        if (undo.Count > Capacity) undo.RemoveAt(0);
        redo.Clear();
    }

    public Entry? Peek(bool isUndo)
    {
        var stack = isUndo ? undo : redo;
        return stack.Count == 0 ? null : stack[^1];
    }

    public void Move(bool isUndo)
    {
        var source = isUndo ? undo : redo;
        var target = isUndo ? redo : undo;
        target.Add(source[^1]);
        source.RemoveAt(source.Count - 1);
    }

    public void Clear() { pending = null; undo.Clear(); redo.Clear(); }
}
