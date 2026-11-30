using Orbit.Domain.Parameters;
using Xunit;

namespace Orbit.Domain.Tests;

public sealed class ParameterChoiceValidationTests
{
    private static Parameter Create(params ParameterChoice[] choices) =>
        new(Guid.NewGuid(), new ParameterDefinition("test", "Test", 0, -1, 1,
            ParameterUnit.Normalized, ParameterScale.Linear, false, Smoothing: ParameterSmoothing.None)
            { Choices = choices });

    [Fact]
    public void OrderedAndUnorderedUniqueChoicesRemainValid()
    {
        Assert.Equal(0d, Create(new(-1, "Low"), new(0, "Default"), new(1, "High")).BaseValue);
        Assert.Equal(0d, Create(new(1, "High"), new(-1, "Low"), new(0, "Default")).BaseValue);
        Assert.Equal(0d, Create(new ParameterChoice(0, "Only")).BaseValue);
    }

    [Fact]
    public void RejectsAdjacentAndNonAdjacentDuplicatesAndInvalidEntries()
    {
        Assert.Throws<ArgumentException>(() => Create(new(0, "Default"), new(0, "Duplicate")));
        Assert.Throws<ArgumentException>(() => Create(new(0, "Default"), new(1, "High"), new(0, "Duplicate")));
        Assert.Throws<ArgumentException>(() => Create(new(0, "Default"), new(2, "Outside")));
        Assert.Throws<ArgumentException>(() => Create(new(0, "Default"), new(double.NaN, "Invalid")));
        Assert.Throws<ArgumentException>(() => Create(new(0, "Default"), new(1, " ")));
        Assert.Throws<ArgumentException>(() => Create());
        Assert.Throws<ArgumentException>(() => Create(new ParameterChoice(1, "Missing default")));
    }
}
