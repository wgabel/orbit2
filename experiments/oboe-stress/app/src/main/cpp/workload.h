#pragma once
#include <array>
#include <algorithm>
#include <cmath>
#include <cstdint>

// Fixed, deterministic synthetic DSP, not a reconstruction of an Orbit patch.
// Every voice has two quadrature oscillators, a nonlinear stage, two low-pass
// states and a short feedback delay. All storage is allocated before playback.
class Workload {
public:
    static constexpr int MaxVoices = 256;
    static constexpr int DelayFrames = 2048;

    void reset(int count, int rate) {
        count_ = std::clamp(count, 1, MaxVoices);
        for (int i = 0; i < count_; ++i) {
            auto& v = voices_[i];
            v = Voice{};
            const float hz = 55.0f * std::pow(2.0f, (i % 36) / 12.0f);
            const float a = 6.28318530718f * hz / rate;
            v.c1 = std::cos(a); v.s1 = std::sin(a);
            v.c2 = std::cos(a * 2.003f); v.s2 = std::sin(a * 2.003f);
            v.lp = 1.0f - std::exp(-6.28318530718f * (600.0f + 30.0f * (i % 31)) / rate);
            v.x1 = std::cos(i * 0.71f); v.y1 = std::sin(i * 0.71f);
            v.x2 = std::cos(i * 0.39f); v.y2 = std::sin(i * 0.39f);
        }
        fade_ = 0.0f;
        fadeStep_ = 1.0f / (0.05f * rate);
    }

    void render(float* out, int frames) noexcept {
        for (int f = 0; f < frames; ++f) {
            float sum = 0.0f;
            for (int i = 0; i < count_; ++i) {
                auto& v = voices_[i];
                rotate(v.x1, v.y1, v.c1, v.s1);
                rotate(v.x2, v.y2, v.c2, v.s2);
                // Bounded soft nonlinearity. Keep oscillators normalized without
                // a transcendental operation in each sample.
                const float source = 0.75f * v.x1 + 0.25f * v.x2;
                const float shaped = source / (1.0f + std::abs(source));
                v.low1 += v.lp * (shaped - v.low1);
                v.low2 += 0.25f * v.lp * (v.low1 - v.low2);
                const float delayed = v.delay[v.pos];
                v.delay[v.pos] = v.low2 + 0.28f * delayed;
                v.pos = (v.pos + 1) & (DelayFrames - 1);
                sum += v.low2 + 0.35f * delayed;
            }
            fade_ = std::min(1.0f, fade_ + fadeStep_);
            out[f] = std::clamp(sum * (0.09f / count_) * fade_, -0.12f, 0.12f);
        }
    }

private:
    struct Voice {
        float x1=1, y1=0, x2=1, y2=0, c1=1, s1=0, c2=1, s2=0;
        float lp=0, low1=0, low2=0;
        unsigned pos=0;
        std::array<float, DelayFrames> delay{};
    };
    static void rotate(float& x, float& y, float c, float s) noexcept {
        const float nx = c*x - s*y;
        const float ny = s*x + c*y;
        const float correction = 1.5f - 0.5f*(nx*nx + ny*ny);
        x = nx*correction; y = ny*correction;
    }
    std::array<Voice, MaxVoices> voices_{};
    int count_=1;
    float fade_=0, fadeStep_=0;
};
