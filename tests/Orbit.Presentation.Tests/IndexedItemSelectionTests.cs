using Orbit.Presentation.Controls;
using Xunit;

namespace Orbit.Presentation.Tests;

public sealed class IndexedItemSelectionTests
{
    [Theory]
    [InlineData(0, null)]
    [InlineData(0, 0)]
    [InlineData(3, null)]
    [InlineData(3, -1)]
    [InlineData(3, 3)]
    public void EmptyOrInvalidSelectionHasNoNavigation(int count, int? index)
    {
        var selection = new IndexedItemSelection(count, index);
        Assert.False(selection.HasSelection);
        Assert.Null(selection.DisplayNumber);
        Assert.Null(selection.PreviousIndex);
        Assert.Null(selection.NextIndex);
    }

    [Theory]
    [InlineData(1, 0, 1, null, null)]
    [InlineData(3, 0, 1, null, 1)]
    [InlineData(3, 1, 2, 0, 2)]
    [InlineData(3, 2, 3, 1, null)]
    public void SelectionUsesOneBasedDisplayAndBoundedNavigation(int count, int index, int number, int? previous, int? next)
    {
        var selection = new IndexedItemSelection(count, index);
        Assert.True(selection.HasSelection);
        Assert.Equal<int?>(number, selection.DisplayNumber);
        Assert.Equal(previous, selection.PreviousIndex);
        Assert.Equal(next, selection.NextIndex);
    }
}
