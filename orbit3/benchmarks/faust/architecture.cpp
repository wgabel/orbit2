// Benchmark-only host for a generated Faust DSP class. No audio device or UI.
// Buffer ownership and timing match the Rust benchmark; analysis is outside compute.
#include <algorithm>
#include <array>
#include <chrono>
#include <cmath>
#include <iomanip>
#include <iostream>
#include <numeric>
#include <vector>
#include "faust/dsp/dsp.h"
#include "faust/gui/UI.h"
#include "faust/gui/meta.h"

<<includeIntrinsic>>
<<includeclass>>

int main() {
    constexpr int rate = 48000;
    constexpr int frames = 128;
    constexpr int warmup = 256;
    constexpr int blocks = 10000;
    constexpr double deadline = double(frames) / rate * 1e9;
    BenchmarkDSP dsp;
    dsp.init(rate);
    if (dsp.getNumInputs() != 0 || dsp.getNumOutputs() != 1) return 1;
    std::array<FAUSTFLOAT, frames> output{};
    FAUSTFLOAT* outputs[] = {output.data()};
    std::vector<double> timings;
    timings.reserve(blocks);
    for (int i = 0; i < warmup; ++i) dsp.compute(frames, nullptr, outputs);
    double energy = 0.0;
    double peak = 0.0;
    for (int i = 0; i < blocks; ++i) {
        const auto start = std::chrono::steady_clock::now();
        dsp.compute(frames, nullptr, outputs);
        const auto end = std::chrono::steady_clock::now();
        timings.push_back(std::chrono::duration<double, std::nano>(end - start).count());
        for (double sample : output) {
            if (!std::isfinite(sample)) return 2;
            energy += sample * sample;
            peak = std::max(peak, std::abs(sample));
        }
    }
    const double mean = std::accumulate(timings.begin(), timings.end(), 0.0) / blocks;
    std::sort(timings.begin(), timings.end());
    const auto misses = std::count_if(timings.begin(), timings.end(),
        [=](double duration) { return duration > deadline; });
    std::cout << std::setprecision(12)
        << "{\"backend\":\"faust_fused\",\"voices\":" << VOICE_COUNT
        << ",\"sample_rate\":" << rate << ",\"frames\":" << frames
        << ",\"blocks\":" << blocks << ",\"mean_ns\":" << mean
        << ",\"p95_ns\":" << timings[blocks * 95 / 100 - 1]
        << ",\"p99_ns\":" << timings[blocks * 99 / 100 - 1]
        << ",\"max_ns\":" << timings.back()
        << ",\"deadline_ns\":" << deadline << ",\"deadline_misses\":" << misses
        << ",\"rms\":" << std::sqrt(energy / (blocks * frames))
        << ",\"peak\":" << peak << "}\n";
}
