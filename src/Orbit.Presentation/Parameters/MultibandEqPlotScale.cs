namespace Orbit.Presentation.Parameters;

/// <summary>Physical-frequency mapping for the EQ plot, independent of slider display scaling.</summary>
public static class MultibandEqPlotScale
{
    public const double MinimumFrequency = 20;
    public const double MaximumFrequency = 20000;
    public const double MaximumGain = 18;

    public static double FrequencyPosition(double frequency, double maximum) =>
        Math.Log(Math.Clamp(frequency, MinimumFrequency, maximum) / MinimumFrequency) / Math.Log(maximum / MinimumFrequency);
    public static double FrequencyAt(double position, double maximum) =>
        MinimumFrequency * Math.Pow(maximum / MinimumFrequency, Math.Clamp(position, 0, 1));
    public static double GainPosition(double gain) => (MaximumGain - Math.Clamp(gain, -MaximumGain, MaximumGain)) / (2 * MaximumGain);
    public static double GainAt(double position) => MaximumGain * (1 - 2 * Math.Clamp(position, 0, 1));
}
