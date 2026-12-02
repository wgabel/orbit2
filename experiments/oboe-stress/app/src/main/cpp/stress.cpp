#include <jni.h>
#include <oboe/Oboe.h>
#include <array>
#include <atomic>
#include <chrono>
#include <cstdint>
#include <iomanip>
#include <memory>
#include <sstream>
#include <string>
#include "workload.h"

namespace {
using Clock = std::chrono::steady_clock;
constexpr unsigned Bins = 41; // 5%-wide upper bounds; last bin is >200%.
class Engine final : public oboe::AudioStreamDataCallback, public oboe::AudioStreamErrorCallback {
public:
    std::string start(int voices, int bursts) {
        stop();
        count_ = std::clamp(voices, 1, Workload::MaxVoices);
        requestedBursts_ = std::clamp(bursts, 2, 8);
        callbacks_=0; frames_=0; missed_=0; maxPermille_=0; maxUs_=0;
        for(auto& bin : histogram_) bin.store(0, std::memory_order_relaxed);
        error_=0; baseline_=-1; lastXruns_=-1; rate_=0; buffer_=0; burst_=0;
        bufferResult_=0; api_=-1; sharing_=-1; performance_=-1;
        oboe::AudioStreamBuilder builder;
        builder.setDirection(oboe::Direction::Output);
        builder.setPerformanceMode(oboe::PerformanceMode::LowLatency);
        builder.setSharingMode(oboe::SharingMode::Exclusive);
        builder.setFormat(oboe::AudioFormat::Float);
        builder.setChannelCount(1);
        builder.setDataCallback(this);
        builder.setErrorCallback(this);
        auto result = builder.openStream(stream_);
        if(result != oboe::Result::OK) {
            builder.setSharingMode(oboe::SharingMode::Shared);
            result = builder.openStream(stream_);
        }
        if(result != oboe::Result::OK || !stream_) {
            stream_.reset();
            return std::string("Open failed: ") + oboe::convertToText(result);
        }
        if(stream_->getFormat()!=oboe::AudioFormat::Float || stream_->getChannelCount()!=1) {
            stop();
            return "Device did not provide the requested mono float stream.";
        }
        rate_=stream_->getSampleRate(); burst_=stream_->getFramesPerBurst();
        if(rate_<=0 || burst_<=0) { stop(); return "Invalid stream rate or burst."; }
        api_=static_cast<int>(stream_->getAudioApi());
        sharing_=static_cast<int>(stream_->getSharingMode());
        performance_=static_cast<int>(stream_->getPerformanceMode());
        auto resized=stream_->setBufferSizeInFrames(burst_*requestedBursts_);
        bufferResult_=static_cast<int>(resized.error());
        buffer_=stream_->getBufferSizeInFrames();
        workload_.reset(count_,rate_);
        auto xr=stream_->getXRunCount();
        baseline_=xr ? xr.value() : -1;
        lastXruns_=baseline_;
        result=stream_->requestStart();
        if(result!=oboe::Result::OK) { stop(); return std::string("Start failed: ")+oboe::convertToText(result); }
        return "";
    }

    oboe::DataCallbackResult onAudioReady(oboe::AudioStream*, void* data, int32_t n) override {
        const auto start=Clock::now();
        if(n<=0) return oboe::DataCallbackResult::Continue;
        workload_.render(static_cast<float*>(data),n);
        const auto elapsed=std::chrono::duration_cast<std::chrono::nanoseconds>(Clock::now()-start).count();
        const uint64_t ns=static_cast<uint64_t>(std::max<int64_t>(0,elapsed));
        const uint64_t budget=1000000000ULL*static_cast<uint64_t>(n)/static_cast<unsigned>(rate_);
        const unsigned permille=static_cast<unsigned>(std::min<uint64_t>(1000000, ns*1000/budget));
        const unsigned bin=std::min(Bins-1, (permille+49)/50 == 0 ? 0u : (permille+49)/50-1);
        histogram_[bin].fetch_add(1,std::memory_order_relaxed);
        if(ns>budget) missed_.fetch_add(1,std::memory_order_relaxed);
        // Only this callback writes maxima; UI reads atomically.
        if(permille>maxPermille_.load(std::memory_order_relaxed)) maxPermille_.store(permille,std::memory_order_relaxed);
        const unsigned us=static_cast<unsigned>(std::min<uint64_t>(UINT32_MAX,ns/1000));
        if(us>maxUs_.load(std::memory_order_relaxed)) maxUs_.store(us,std::memory_order_relaxed);
        frames_.fetch_add(static_cast<uint64_t>(n),std::memory_order_relaxed);
        callbacks_.fetch_add(1,std::memory_order_relaxed);
        return oboe::DataCallbackResult::Continue;
    }

    void onErrorAfterClose(oboe::AudioStream*, oboe::Result error) override {
        error_.store(static_cast<int>(error),std::memory_order_release);
    }

    void stop() {
        if(!stream_) return;
        // All stream management runs on the Java UI thread, not in the callback.
        if(error_.load(std::memory_order_acquire)==0 &&
           stream_->getState()!=oboe::StreamState::Closed &&
           stream_->getState()!=oboe::StreamState::Disconnected) {
            stream_->stop();
            pollXruns();
        }
        if(stream_->getState()!=oboe::StreamState::Closed) stream_->close();
        stream_.reset();
    }

    std::string report() {
        if(stream_ && error_.load(std::memory_order_acquire)==0 &&
           stream_->getState()!=oboe::StreamState::Closed &&
           stream_->getState()!=oboe::StreamState::Disconnected) pollXruns();
        std::array<uint64_t,Bins> counts{};
        uint64_t total=0;
        for(unsigned i=0;i<Bins;++i) { counts[i]=histogram_[i].load(std::memory_order_relaxed); total+=counts[i]; }
        auto percentile=[&](unsigned p)->std::string {
            if(!total) return "N/A";
            const uint64_t target=(total*p+99)/100;
            uint64_t cumulative=0;
            for(unsigned i=0;i<Bins;++i) {
                cumulative+=counts[i];
                if(cumulative>=target) return i==Bins-1 ? ">200%" : "<= "+std::to_string((i+1)*5)+"%";
            }
            return "N/A";
        };
        std::ostringstream s;
        s<<"Orbit Oboe stress v1 / Oboe 1.9.3\n"
         <<"Workload: dual oscillator + soft shape + 2 LP + feedback delay per voice\n"
         <<"Voices: "<<count_<<"\nRate: "<<rate_<<" Hz\n"
         <<"API enum: "<<api_<<" (AAudio=2, OpenSLES=1)\n"
         <<"Sharing enum: "<<sharing_<<" (Exclusive=0, Shared=1)\n"
         <<"Performance enum: "<<performance_<<" (LowLatency=12)\n"
         <<"Burst: "<<burst_<<" frames\nRequested buffer bursts: "<<requestedBursts_
         <<"\nActual buffer: "<<buffer_<<" frames\nBuffer result: "<<bufferResult_
         <<"\nCallbacks: "<<callbacks_.load()<<"\nRendered seconds: "<<std::fixed<<std::setprecision(2)
         <<(rate_>0?static_cast<double>(frames_.load())/rate_:0.0)
         <<"\nDSP p50: "<<percentile(50)<<"\nDSP p95: "<<percentile(95)
         <<"\nDSP p99: "<<percentile(99)<<"\nMax DSP: "<<maxPermille_.load()/10.0<<"%"
         <<"\nMax render time: "<<maxUs_.load()<<" us"
         <<"\nCallbacks over sample budget: "<<missed_.load()<<"\nOboe xrun delta: ";
        if(baseline_<0 || lastXruns_<baseline_) s<<"N/A"; else s<<(lastXruns_-baseline_);
        s<<"\nStream error code: "<<error_.load()<<"\n";
        return s.str();
    }
private:
    void pollXruns() {
        auto r=stream_->getXRunCount();
        lastXruns_=r ? r.value() : -1;
    }
    Workload workload_;
    std::shared_ptr<oboe::AudioStream> stream_;
    int count_=0, requestedBursts_=0, rate_=0, burst_=0, buffer_=0, bufferResult_=0;
    int api_=-1, sharing_=-1, performance_=-1, baseline_=-1, lastXruns_=-1;
    std::atomic<int> error_{0};
    std::atomic<uint64_t> callbacks_{0}, frames_{0}, missed_{0};
    std::atomic<unsigned> maxPermille_{0}, maxUs_{0};
    std::array<std::atomic<uint64_t>,Bins> histogram_{};
};
static_assert(std::atomic<uint64_t>::is_always_lock_free, "Benchmark requires lock-free 64-bit counters");
Engine engine;
}
extern "C" JNIEXPORT jstring JNICALL
Java_org_orbit2_oboestress_MainActivity_nativeStart(JNIEnv* env,jclass,jint voices,jint bursts) {
    return env->NewStringUTF(engine.start(voices,bursts).c_str());
}
extern "C" JNIEXPORT jstring JNICALL
Java_org_orbit2_oboestress_MainActivity_nativeReport(JNIEnv* env,jclass) {
    return env->NewStringUTF(engine.report().c_str());
}
extern "C" JNIEXPORT void JNICALL
Java_org_orbit2_oboestress_MainActivity_nativeStop(JNIEnv*,jclass) { engine.stop(); }
