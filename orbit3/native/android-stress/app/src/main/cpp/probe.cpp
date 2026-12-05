// Oboe owns the audio callback; the worker owns stream setup, teardown and reporting.
#include <oboe/Oboe.h>
#include <jni.h>
#include <algorithm>
#include <array>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdint>
#include <memory>
#include <sstream>
#include <string>
#include <thread>
#include <time.h>

struct Renderer;
struct PlaybackController;
extern "C" Renderer* orbit_create(uint32_t voices, uint32_t rate, uint32_t mode, uint32_t algorithm, uint32_t execution);
extern "C" Renderer* orbit_create_score(const uint8_t*, size_t, const uint8_t*, size_t, uint32_t, uint64_t, PlaybackController**);
extern "C" bool orbit_submit(PlaybackController*, uint32_t);
extern "C" int32_t orbit_poll_ack(PlaybackController*);
extern "C" void orbit_destroy_controller(PlaybackController*);
extern "C" uint32_t orbit_fused_chain_count(const Renderer*);
extern "C" int32_t orbit_render(Renderer*, float*, uint32_t frames);
extern "C" void orbit_destroy(Renderer*);

namespace {
using Clock = std::chrono::steady_clock;
constexpr uint64_t kBucketNs = 10000;
constexpr size_t kBuckets = 1001;

// Thread CPU clock excludes time spent descheduled. Failure is reported
// as missing data, not a misleading zero measurement.
bool threadCpuNs(uint64_t& value) {
    timespec t{};
    if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &t) != 0) return false;
    value = static_cast<uint64_t>(t.tv_sec) * 1000000000ULL + static_cast<uint64_t>(t.tv_nsec);
    return true;
}

struct Control {
    std::atomic<bool> stop{false};
};

struct Probe : oboe::AudioStreamDataCallback, oboe::AudioStreamErrorCallback {
    Renderer* renderer = nullptr;
    int32_t rate = 0;
    uint64_t callbacks = 0, frames = 0, minFrames = UINT64_MAX, maxFrames = 0;
    uint64_t totalNs = 0, maxNs = 0, misses = 0, renderErrors = 0;
    std::array<uint64_t, kBuckets> histogram{}, cpuHistogram{};
    uint64_t cpuCount = 0, cpuTotalNs = 0, cpuMaxNs = 0, cpuMisses = 0;
    uint64_t renderTotalNs = 0, renderMaxNs = 0;
    uint64_t offCpuTotalNs = 0, offCpuMaxNs = 0;
    double peak = 0.0, sumSquares = 0.0;
    uint64_t nonzeroSamples = 0, nonfiniteSamples = 0;
    std::atomic<int32_t> streamError{0};
    std::atomic<uint64_t> musicalFrames{0};

    // Stream is opened but not started before setting renderer and rate.
    // The callback alone writes these counters. Read only after stream closure.
    oboe::DataCallbackResult onAudioReady(oboe::AudioStream*, void* data, int32_t n) override {
        auto* output = static_cast<float*>(data);
        if (n <= 0) return oboe::DataCallbackResult::Continue;
        const auto start = Clock::now();
        uint64_t cpuStart = 0, cpuEnd = 0;
        const bool cpuStarted = threadCpuNs(cpuStart);
        const auto renderStart = Clock::now();
        const auto advanced = orbit_render(renderer, output, static_cast<uint32_t>(n));
        const bool ok = advanced >= 0;
        if (ok) musicalFrames.fetch_add(static_cast<uint64_t>(advanced), std::memory_order_relaxed);
        const auto renderNs = static_cast<uint64_t>(
            std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - renderStart).count());
        renderTotalNs += renderNs;
        renderMaxNs = std::max(renderMaxNs, renderNs);
        if (!ok) {
            std::fill_n(output, n, 0.0f);
            ++renderErrors;
        }
        // Inspect the exact samples submitted to Oboe, without allocating.
        // Count invalid samples separately and replace them with silence.
        for (int32_t i = 0; i < n; ++i) {
            if (!std::isfinite(output[i])) {
                ++nonfiniteSamples;
                output[i] = 0.0f;
            }
            const double value = static_cast<double>(output[i]);
            peak = std::max(peak, std::abs(value));
            sumSquares += value * value;
            nonzeroSamples += value != 0.0;
        }
        const bool cpuFinished = threadCpuNs(cpuEnd);
        const auto elapsed = static_cast<uint64_t>(
            std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now() - start).count());
        ++callbacks;
        frames += static_cast<uint64_t>(n);
        minFrames = std::min(minFrames, static_cast<uint64_t>(n));
        maxFrames = std::max(maxFrames, static_cast<uint64_t>(n));
        totalNs += elapsed;
        maxNs = std::max(maxNs, elapsed);
        const auto budget = static_cast<uint64_t>(n) * 1000000000ULL / rate;
        if (elapsed > budget) ++misses;
        if (cpuStarted && cpuFinished && cpuEnd >= cpuStart) {
            const auto cpu = cpuEnd - cpuStart;
            ++cpuCount;
            cpuTotalNs += cpu;
            cpuMaxNs = std::max(cpuMaxNs, cpu);
            if (cpu > budget) ++cpuMisses;
            ++cpuHistogram[std::min<uint64_t>(cpu / kBucketNs, kBuckets - 1)];
            // CPU and wall intervals are not identical; this is an estimate,
            // not a scheduler trace. Clamp clock/measurement overhead.
            const auto offCpu = elapsed > cpu ? elapsed - cpu : 0;
            offCpuTotalNs += offCpu;
            offCpuMaxNs = std::max(offCpuMaxNs, offCpu);
        }
        ++histogram[std::min<uint64_t>(elapsed / kBucketNs, kBuckets - 1)];
        return ok ? oboe::DataCallbackResult::Continue : oboe::DataCallbackResult::Stop;
    }

    // Defer all stop/close operations to the worker. Returning true opts out
    // of Oboe's automatic error teardown; the worker must close the stream.
    bool onError(oboe::AudioStream*, oboe::Result result) override {
        streamError.store(static_cast<int32_t>(result), std::memory_order_release);
        return true;
    }

    static uint64_t percentile(const std::array<uint64_t, kBuckets>& buckets,
                               uint64_t count, uint64_t maximum, unsigned percent) {
        if (!count) return 0;
        const auto rank = (count * percent + 99) / 100;
        uint64_t cumulative = 0;
        for (size_t i = 0; i < buckets.size(); ++i) {
            cumulative += buckets[i];
            if (cumulative >= rank)
                return i + 1 == buckets.size() ? maximum :
                    std::min((i + 1) * kBucketNs, maximum);
        }
        return maximum;
    }
};

std::string failure(const char* stage, int code) {
    std::ostringstream s;
    s << "{\"status\":\"error\",\"stage\":\"" << stage << "\",\"code\":" << code << "}";
    return s.str();
}

// Only the worker waits; the callback acknowledges without blocking.
bool command(PlaybackController* playback, uint32_t request, const Probe& probe, const Control& control) {
    if (!orbit_submit(playback, request)) return false;
    const auto deadline = Clock::now() + std::chrono::seconds(3);
    while (Clock::now() < deadline && !control.stop.load(std::memory_order_acquire) &&
           probe.streamError.load(std::memory_order_acquire) == 0) {
        const auto ack = orbit_poll_ack(playback);
        if (ack != 0) return ack == 1;
        std::this_thread::sleep_for(std::chrono::milliseconds(5));
    }
    return false;
}

std::string run(Control& control, int voices, int seconds, int requestedBuffer, int mode, int algorithm, int execution,
                const std::string& patch, const std::string& score, bool exercise) {
    if (voices < 1 || voices > 512 || seconds < 1 || seconds > 1800 ||
        requestedBuffer < 0 || requestedBuffer > 8192 || mode < 0 || mode > 3 ||
        (mode == 2 && voices != 1) || algorithm < 0 || algorithm > 2 || execution < 0 || execution > 1) return failure("arguments", -1);
    auto probe = std::make_shared<Probe>();
    std::shared_ptr<oboe::AudioStream> stream;
    oboe::AudioStreamBuilder builder;
    builder.setDirection(oboe::Direction::Output);
    builder.setUsage(oboe::Usage::Media);
    builder.setContentType(oboe::ContentType::Music);
    builder.setPerformanceMode(oboe::PerformanceMode::LowLatency);
    builder.setSharingMode(oboe::SharingMode::Exclusive);
    builder.setFormat(oboe::AudioFormat::Float);
    builder.setChannelCount(1);
    builder.setDataCallback(probe);
    builder.setErrorCallback(probe);
    auto opened = builder.openStream(stream);
    if (opened != oboe::Result::OK) {
        builder.setSharingMode(oboe::SharingMode::Shared);
        opened = builder.openStream(stream);
    }
    if (opened != oboe::Result::OK) return failure("open", static_cast<int>(opened));
    if (stream->getChannelCount() != 1 || stream->getFormat() != oboe::AudioFormat::Float ||
        stream->getSampleRate() <= 0) {
        stream->close();
        return failure("format", -1);
    }
    probe->rate = stream->getSampleRate();
    const int burst = stream->getFramesPerBurst();
    const int capacity = stream->getBufferCapacityInFrames();
    const int api = static_cast<int>(stream->getAudioApi());
    const int deviceId = stream->getDeviceId();
    const int sharing = static_cast<int>(stream->getSharingMode());
    const int performance = static_cast<int>(stream->getPerformanceMode());
    if (requestedBuffer > 0) {
        auto result = stream->setBufferSizeInFrames(requestedBuffer);
        if (!result) {
            stream->close();
            return failure("buffer_size", static_cast<int>(result.error()));
        }
    }
    const int buffer = stream->getBufferSizeInFrames();
    const bool scheduled = mode == 3;
    const auto durationFrames = static_cast<uint64_t>(probe->rate) * static_cast<uint64_t>(seconds);
    PlaybackController* playback = nullptr;
    if (scheduled) {
        probe->renderer = orbit_create_score(
            reinterpret_cast<const uint8_t*>(patch.data()), patch.size(),
            reinterpret_cast<const uint8_t*>(score.data()), score.size(),
            static_cast<uint32_t>(probe->rate), durationFrames, &playback);
    } else {
        probe->renderer = orbit_create(static_cast<uint32_t>(voices), static_cast<uint32_t>(probe->rate),
                                       static_cast<uint32_t>(mode), static_cast<uint32_t>(algorithm), static_cast<uint32_t>(execution));
    }
    if (!probe->renderer) {
        stream->close();
        return failure("prepare", -1);
    }
    const auto fusedChains = orbit_fused_chain_count(probe->renderer);
    const auto initialXruns = stream->getXRunCount();
    const auto started = stream->requestStart();
    if (started != oboe::Result::OK) {
        stream->close();
        orbit_destroy(probe->renderer);
        orbit_destroy_controller(playback);
        return failure("start", static_cast<int>(started));
    }
    const auto start = Clock::now();
    const auto end = start + std::chrono::seconds(seconds + (scheduled ? 10 : 0));
    bool commandsOk = !scheduled || command(playback, 1, *probe, control);
    bool exercised = false;
    while (commandsOk && Clock::now() < end && !control.stop.load(std::memory_order_acquire) &&
           probe->streamError.load(std::memory_order_acquire) == 0) {
        if (scheduled) {
            const auto position = probe->musicalFrames.load(std::memory_order_relaxed);
            if (position >= durationFrames) break;
            if (exercise && !exercised && position >= durationFrames / 2) {
                commandsOk = command(playback, 2, *probe, control);
                if (commandsOk) {
                    std::this_thread::sleep_for(std::chrono::milliseconds(250));
                    commandsOk = command(playback, 1, *probe, control);
                }
                exercised = commandsOk;
            }
        }
        std::this_thread::sleep_for(std::chrono::milliseconds(20));
    }
    const bool scoreComplete = !scheduled || probe->musicalFrames.load(std::memory_order_relaxed) >= durationFrames;
    if (scheduled && scoreComplete && commandsOk && !control.stop.load(std::memory_order_acquire)) {
        commandsOk = command(playback, 3, *probe, control);
        // Grace period for queued output; not an acoustic completion guarantee.
        std::this_thread::sleep_for(std::chrono::milliseconds(250));
    }
    const auto elapsed = std::chrono::duration<double>(Clock::now() - start).count();
    const auto stopped = stream->stop();
    const auto finalXruns = stream->getXRunCount();
    const auto closed = stream->close();
    orbit_destroy(probe->renderer);
    orbit_destroy_controller(playback);
    probe->renderer = nullptr;

    const int streamError = probe->streamError.load(std::memory_order_acquire);
    const bool success = commandsOk && scoreComplete && (!scheduled || !exercise || exercised) &&
        probe->callbacks > 0 && (scheduled || probe->nonzeroSamples > 0) &&
        !probe->nonfiniteSamples && !probe->renderErrors && !streamError &&
        stopped == oboe::Result::OK && closed == oboe::Result::OK;
    std::ostringstream s;
    s << "{\"status\":\"" << (success ? "ok" : "error") << "\""
      << ",\"backend\":\"oboe\",\"audio_api\":" << api << ",\"sharing_mode\":" << sharing
      << ",\"output_device_id\":" << deviceId
      << ",\"test_mode\":\"" << (scheduled ? "scheduled_score" : mode == 2 ? "reference_880hz" : mode == 1 ? "audible_stress_880hz" : "original_stress") << "\""
      << ",\"sine_algorithm\":\"" << (scheduled ? "fixed_point_table" : algorithm == 0 ? "direct" : algorithm == 1 ? "interpolated_table" : "fixed_point_table") << "\""
      << ",\"execution_mode\":\"" << (scheduled ? "fused_chains" : execution == 0 ? "separate" : "fused_chains") << "\""
      << ",\"musical_frames\":" << probe->musicalFrames.load(std::memory_order_relaxed)
      << ",\"score_complete\":" << (scoreComplete ? "true" : "false")
      << ",\"commands_ok\":" << (commandsOk ? "true" : "false")
      << ",\"controls_exercised\":" << (exercised ? "true" : "false")
      << ",\"fused_chain_count\":" << fusedChains
      << ",\"signal_peak\":" << probe->peak
      << ",\"signal_rms\":" << (probe->frames ? std::sqrt(probe->sumSquares / probe->frames) : 0.0)
      << ",\"nonzero_samples\":" << probe->nonzeroSamples
      << ",\"nonfinite_samples\":" << probe->nonfiniteSamples
      << ",\"performance_mode\":" << performance << ",\"sample_rate\":" << probe->rate
      << ",\"voices\":" << voices << ",\"channels\":1,\"frames_per_burst\":" << burst
      << ",\"buffer_capacity_frames\":" << capacity << ",\"buffer_size_frames\":" << buffer
      << ",\"requested_buffer_frames\":" << requestedBuffer << ",\"requested_seconds\":" << seconds
      << ",\"elapsed_seconds\":" << elapsed << ",\"cancelled\":"
      << (control.stop.load() ? "true" : "false")
      << ",\"callbacks\":" << probe->callbacks << ",\"frames\":" << probe->frames
      << ",\"min_callback_frames\":" << (probe->callbacks ? probe->minFrames : 0)
      << ",\"max_callback_frames\":" << probe->maxFrames
      << ",\"mean_callback_ns\":" << (probe->callbacks ? double(probe->totalNs) / probe->callbacks : 0.0)
      << ",\"p95_callback_upper_ns\":" << Probe::percentile(probe->histogram, probe->callbacks, probe->maxNs, 95)
      << ",\"p99_callback_upper_ns\":" << Probe::percentile(probe->histogram, probe->callbacks, probe->maxNs, 99)
      << ",\"max_callback_ns\":" << probe->maxNs << ",\"processing_budget_misses\":" << probe->misses
      << ",\"mean_render_wall_ns\":" << (probe->callbacks ? double(probe->renderTotalNs) / probe->callbacks : 0.0)
      << ",\"max_render_wall_ns\":" << probe->renderMaxNs
      << ",\"thread_cpu_samples\":" << probe->cpuCount;
    if (probe->cpuCount) {
        s << ",\"mean_callback_cpu_ns\":" << double(probe->cpuTotalNs) / probe->cpuCount
          << ",\"p95_callback_cpu_upper_ns\":" << Probe::percentile(probe->cpuHistogram, probe->cpuCount, probe->cpuMaxNs, 95)
          << ",\"p99_callback_cpu_upper_ns\":" << Probe::percentile(probe->cpuHistogram, probe->cpuCount, probe->cpuMaxNs, 99)
          << ",\"max_callback_cpu_ns\":" << probe->cpuMaxNs
          << ",\"cpu_budget_misses\":" << probe->cpuMisses
          << ",\"mean_off_cpu_estimate_ns\":" << double(probe->offCpuTotalNs) / probe->cpuCount
          << ",\"max_off_cpu_estimate_ns\":" << probe->offCpuMaxNs;
    } else {
        s << ",\"mean_callback_cpu_ns\":null,\"p95_callback_cpu_upper_ns\":null"
          << ",\"p99_callback_cpu_upper_ns\":null,\"max_callback_cpu_ns\":null"
          << ",\"cpu_budget_misses\":null,\"mean_off_cpu_estimate_ns\":null,\"max_off_cpu_estimate_ns\":null";
    }
    s << ",\"render_errors\":" << probe->renderErrors << ",\"stream_error\":" << streamError
      << ",\"stop_result\":" << static_cast<int>(stopped) << ",\"close_result\":" << static_cast<int>(closed)
      << ",\"hardware_underruns\":";
    if (initialXruns && finalXruns && finalXruns.value() >= initialXruns.value())
        s << finalXruns.value() - initialXruns.value();
    else s << "null";
    s << "}";
    return s.str();
}
} // namespace

extern "C" JNIEXPORT jlong JNICALL
Java_org_orbit3_stress_MainActivity_nativeCreate(JNIEnv*, jclass) {
    return reinterpret_cast<jlong>(new Control());
}
extern "C" JNIEXPORT void JNICALL
Java_org_orbit3_stress_MainActivity_nativeCancel(JNIEnv*, jclass, jlong handle) {
    reinterpret_cast<Control*>(handle)->stop.store(true, std::memory_order_release);
}
extern "C" JNIEXPORT jstring JNICALL
Java_org_orbit3_stress_MainActivity_nativeRun(JNIEnv* env, jclass, jlong handle,
                                             jint voices, jint seconds, jint buffer, jint mode, jint algorithm, jint execution,
                                             jbyteArray patch, jbyteArray score, jboolean exercise) {
    std::string patchJson, scoreJson;
    if (mode == 3) {
        if (!patch || !score) return env->NewStringUTF(failure("score_arguments", -1).c_str());
        const auto patchLen = env->GetArrayLength(patch);
        const auto scoreLen = env->GetArrayLength(score);
        if (patchLen > 1024 * 1024 || scoreLen > 1024 * 1024)
            return env->NewStringUTF(failure("score_size", -1).c_str());
        patchJson.resize(static_cast<size_t>(patchLen));
        scoreJson.resize(static_cast<size_t>(scoreLen));
        env->GetByteArrayRegion(patch, 0, patchLen, reinterpret_cast<jbyte*>(patchJson.data()));
        env->GetByteArrayRegion(score, 0, scoreLen, reinterpret_cast<jbyte*>(scoreJson.data()));
        if (env->ExceptionCheck()) return nullptr;
    }
    const auto report = run(*reinterpret_cast<Control*>(handle), voices, seconds, buffer, mode, algorithm, execution,
                            patchJson, scoreJson, exercise == JNI_TRUE);
    return env->NewStringUTF(report.c_str());
}
extern "C" JNIEXPORT void JNICALL
Java_org_orbit3_stress_MainActivity_nativeDestroy(JNIEnv*, jclass, jlong handle) {
    delete reinterpret_cast<Control*>(handle);
}
