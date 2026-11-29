using Orbit.Domain.Nodes.Generators;
using Orbit.Domain.Nodes.Processors;

namespace Orbit.Audio.Compilation.Emitters;

/// <summary>Close/room microphone-inspired one-shot, with signed frequency and phase excitation.</summary>
public sealed class KickDrumFaustEmitter : IFaustNodeEmitter
{
    public string TypeKey => KickDrumGenerator.NodeType;

    public string Emit(FaustNodeContext context)
    {
        var trigger = context.Input("trigger-in");
        var power = context.Parameter("power");
        var size = context.Parameter("size");
        var damping = context.Parameter("damping");
        var noise = FaustNoiseSpectra.Emit(NoiseColor.White, context.Node.Id);
        var nearHead = FaustStateVariableFilter.EmitPeak("nearRaw", "80.0 - 20.0 * drumSize", "2.0", "3.0");
        var nearMid = FaustStateVariableFilter.EmitPeak("nearHead", "420.0", "-5.0", "0.9");
        var nearMic = FaustStateVariableFilter.EmitPeak("nearMid", "3500.0", "5.0", "0.8");
        var roomHigh = FaustStateVariableFilter.Emit(FilterMode.HighPass, "roomRaw", "75.0", "0.707");
        var roomMic = FaustStateVariableFilter.EmitPeak("roomHigh", "roomHz", "2.0", "1.2");
        return $$"""
            (force * tailWindow * (0.48 * nearMic + 0.23 * roomDelayed)) with {
                hit = ({{trigger}}) > 0.5;
                hold(v) = (step ~ _) with { step(previous) = select2(hit, previous, v); };
                force = hold({{power}});
                drumSize = hold({{size}});
                damp = hold({{damping}});
                age = ((tick ~ _) / ma.SR) with { tick(previous) = select2(hit, min(ma.SR, previous + 1.0), 0.0); };
                // A wrapped signed phase integrator resets on each typed trigger.
                phase(hz) = (advance ~ _) with {
                    wrap(x) = x - floor(x);
                    advance(previous) = select2(hit, wrap(previous + hz / ma.SR), 0.0);
                };
                shape(a, d, c) = min(1.0, age / a) * pow(max(0.0, 1.0 - max(0.0, age - a) / d), c);
                white = ({{noise}});
                roomNoise = white';
                nearHz = 85.0 - 47.0 * drumSize;
                roomHz = 200.0 - 100.0 * drumSize;
                nearDuration = (0.30 - 0.235 * damp) * (0.85 + 0.30 * drumSize);
                roomDuration = (0.34 - 0.25 * damp) * (0.85 + 0.30 * drumSize);
                nearExcite = force * shape(0.0007, 0.010 - 0.007 * damp, 1.8);
                roomExcite = force * shape(0.0015, 0.095 - 0.070 * damp, 1.4);
                nearFrequency = nearHz + (100.0 + 100.0 * force) * exp(-age / 0.009) + 5000.0 * white * nearExcite;
                roomFrequency = roomHz + 1200.0 * roomNoise * roomExcite;
                nearRaw = sin(2.0 * ma.PI * phase(nearFrequency) + 1.65 * white * nearExcite) * shape(0.0007, nearDuration, 2.0);
                roomRaw = sin(2.0 * ma.PI * phase(roomFrequency) + 1.1 * roomNoise * roomExcite) * shape(0.002, roomDuration, 1.8);
                nearHead = ({{nearHead}});
                nearMid = ({{nearMid}});
                nearMic = ({{nearMic}});
                roomHigh = ({{roomHigh}});
                roomMic = ({{roomMic}});
                roomDelayed = roomMic : de.delay(2048, min(2048, int(ma.SR * 0.006)));
                // Preserve the designed decay and allow 60 ms of filter ringing,
                // then taper residual microphone state over 30 ms to exact silence.
                ringEnd = max(0.0007 + nearDuration, 0.008 + roomDuration) + 0.060;
                tailProgress = min(1.0, max(0.0, (age - ringEnd) / 0.030));
                tailWindow = 0.5 * (1.0 + cos(ma.PI * tailProgress));
            }
            """;
    }
}
