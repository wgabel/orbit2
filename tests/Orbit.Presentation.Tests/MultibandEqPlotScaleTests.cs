using Orbit.Presentation.Parameters;
using Xunit;

namespace Orbit.Presentation.Tests;

public sealed class MultibandEqPlotScaleTests
{
    [Theory]
    [InlineData(20)]
    [InlineData(80)]
    [InlineData(1000)]
    [InlineData(20000)]
    public void FrequencyMappingRoundTrips(double frequency)
    {
        var position = MultibandEqPlotScale.FrequencyPosition(frequency, 20000);
        Assert.Equal(frequency, MultibandEqPlotScale.FrequencyAt(position, 20000), 8);
    }

    [Fact]
    public void EqualOctavesHaveEqualWidthAndGainIsLinear()
    {
        var low = MultibandEqPlotScale.FrequencyPosition(40, 20000) - MultibandEqPlotScale.FrequencyPosition(20, 20000);
        var high = MultibandEqPlotScale.FrequencyPosition(8000, 20000) - MultibandEqPlotScale.FrequencyPosition(4000, 20000);
        Assert.Equal(low, high, 10);
        Assert.Equal(0, MultibandEqPlotScale.GainAt(.5));
        Assert.Equal(18, MultibandEqPlotScale.GainAt(0));
        Assert.Equal(-18, MultibandEqPlotScale.GainAt(1));
    }
}
