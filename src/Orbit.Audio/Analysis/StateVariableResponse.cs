using Orbit.Application.Models;
using Orbit.Audio.Compilation;

namespace Orbit.Audio.Analysis;

/// <summary>Exact stationary transfer magnitude of the emitted TPT SVF.
/// The bilinear transform maps s/g to j*tan(pi*f/fs)/tan(pi*fc/fs).
/// Multiply through by (g*cos(pi*f/fs))² to keep Nyquist well-conditioned.</summary>
public static class StateVariableResponse
{
    public static double EffectiveCenter(ProcessorResponseParameters parameters, int sampleRate) =>
        Math.Min(parameters.Frequency, FaustStateVariableFilter.MaximumCutoffRatio * sampleRate);

    public static double Magnitude(ProcessorResponseParameters parameters, int sampleRate, double frequency)
    {
        if (sampleRate <= 2 * ProcessorResponseCapabilities.MinimumFrequency || !double.IsFinite(frequency) ||
            frequency < 0 || frequency > sampleRate / 2.0)
            throw new ArgumentOutOfRangeException(nameof(frequency));
        if (!double.IsFinite(parameters.Frequency) || parameters.Frequency <= 0 ||
            !double.IsFinite(parameters.Q) || parameters.Q <= 0 || !double.IsFinite(parameters.GainDb) ||
            !double.IsFinite(parameters.Wet) || parameters.Wet < 0 || parameters.Wet > 1)
            throw new ArgumentOutOfRangeException(nameof(parameters));

        var g = Math.Tan(Math.PI * EffectiveCenter(parameters, sampleRate) / sampleRate);
        var shelfGain = Math.Pow(10, parameters.GainDb / 40);
        g = parameters.Kind switch
        {
            ProcessorResponseKind.LowShelf => g / Math.Sqrt(shelfGain),
            ProcessorResponseKind.HighShelf => g * Math.Sqrt(shelfGain),
            _ => g
        };
        var angle = Math.PI * frequency / sampleRate;
        var p = Math.Sin(angle);
        var q = g * Math.Cos(angle);
        var real = q * q - p * p;
        var band = p * q;
        var peakGain = parameters.Kind == ProcessorResponseKind.Peaking ? Math.Pow(10, parameters.GainDb / 40) : 1;
        var k = 1 / (parameters.Q * peakGain);
        var imaginary = k * band;
        var denominator = Math.Sqrt(real * real + imaginary * imaginary);
        // Numerators are complex, with the same denominator. Blend dry
        // before taking magnitude; mixing magnitudes would misplot cut modes.
        var (numeratorReal, numeratorImaginary) = parameters.Kind switch
        {
            ProcessorResponseKind.LowPass => (q * q, 0.0),
            ProcessorResponseKind.HighPass => (-p * p, 0.0),
            ProcessorResponseKind.BandPass => (0.0, band),
            ProcessorResponseKind.Notch => (real, 0.0),
            ProcessorResponseKind.Peaking => (real, imaginary * peakGain * peakGain),
            ProcessorResponseKind.LowShelf => (shelfGain * shelfGain * q * q - p * p, imaginary * shelfGain),
            ProcessorResponseKind.HighShelf => (q * q - shelfGain * shelfGain * p * p, imaginary * shelfGain),
            _ => throw new ArgumentOutOfRangeException(nameof(parameters))
        };
        var wet = parameters.Wet;
        var mixedReal = (1 - wet) * real + wet * numeratorReal;
        var mixedImaginary = (1 - wet) * imaginary + wet * numeratorImaginary;
        return Math.Sqrt(mixedReal * mixedReal + mixedImaginary * mixedImaginary) / denominator;
    }

    public static double Decibels(ProcessorResponseParameters parameters, int sampleRate, double frequency) =>
        20 * Math.Log10(Magnitude(parameters, sampleRate, frequency));
}
