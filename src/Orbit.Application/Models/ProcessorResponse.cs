using Orbit.Domain.Nodes.Processors;

namespace Orbit.Application.Models;

/// <summary>Calculated transfer gain (not captured audio or absolute dBFS).</summary>
public enum ProcessorResponseKind { LowPass, HighPass, BandPass, Notch, Peaking, LowShelf, HighShelf }

public readonly record struct ProcessorResponseParameters(ProcessorResponseKind Kind, double Frequency, double Q, double GainDb = 0, double Wet = 1)
{
    public static ProcessorResponseParameters EqBand(MultibandEqMode mode, double frequency, double q, double gain, double enabled) =>
        mode switch
        {
            MultibandEqMode.Bell => new(ProcessorResponseKind.Peaking, frequency, q, gain * enabled),
            MultibandEqMode.LowShelf => new(ProcessorResponseKind.LowShelf, frequency, q, gain * enabled),
            MultibandEqMode.HighShelf => new(ProcessorResponseKind.HighShelf, frequency, q, gain * enabled),
            MultibandEqMode.LowCut => new(ProcessorResponseKind.HighPass, frequency, q, Wet: enabled),
            MultibandEqMode.HighCut => new(ProcessorResponseKind.LowPass, frequency, q, Wet: enabled),
            MultibandEqMode.Notch => new(ProcessorResponseKind.Notch, frequency, q, Wet: enabled),
            _ => throw new ArgumentOutOfRangeException(nameof(mode))
        };
}
public readonly record struct ProcessorResponsePoint(double Frequency, double Decibels);
public sealed record ProcessorResponseSettings(ProcessorResponseParameters Configured, ProcessorResponseParameters? Effective);

public static class ProcessorResponseCapabilities
{
    public const int ReferenceSampleRate = 48000;
    public const double MinimumFrequency = 20;

    public static bool Supports(string typeKey) => typeKey is FilterProcessor.NodeType or ParametricEqProcessor.NodeType;
}
