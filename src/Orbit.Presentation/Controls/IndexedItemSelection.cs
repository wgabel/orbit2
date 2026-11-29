namespace Orbit.Presentation.Controls;

/// <summary>Bounds for a controlled, zero-based selection in an ordered item list.</summary>
public readonly record struct IndexedItemSelection(int Count, int? SelectedIndex)
{
    public bool HasSelection => SelectedIndex is int index && index >= 0 && index < Count;
    public int? DisplayNumber => HasSelection ? SelectedIndex!.Value + 1 : null;
    public int? PreviousIndex => HasSelection && SelectedIndex!.Value > 0 ? SelectedIndex.Value - 1 : null;
    public int? NextIndex => HasSelection && SelectedIndex!.Value < Count - 1 ? SelectedIndex.Value + 1 : null;
}
