# Orbit 2 – isolated Android Oboe stress test

Experiment only; no Orbit production code or DSP migration. Branch base: 4ded15c598b57720bd7ef527336a96d486f798f4.
Android Java activity + C++17 + Oboe 1.9.3, ARM64. Oboe requests low latency and exclusive sharing, with shared fallback. Actual stream settings are reported. The synthetic workload is not Harbour Lights or a Faust/native equivalence test.

## Run on a phone

Download the APK from the branch-only [Oboe stress build](https://github.com/wgabel/orbit2/actions/workflows/oboe-stress.yml) artifact (extract the ZIP), or open this directory in Android Studio and build/install the debug APK. Prerequisites: JDK 17, Gradle 8.9, Android SDK 35, NDK 27.0.12077973 and CMake 3.22.1. From here: `gradle :app:assembleDebug`.

Start with quiet media volume and use the same output route. Test 1, 16, 32, 64, 128 and 256 voices at 2 bursts, 20 seconds each. Repeat the first problematic setting at 4 and 8 bursts. Repeat the highest clean setting for 60 seconds, then run a second time to check thermal effects. Copy each report. Stop if the device gets uncomfortably hot or audio becomes unpleasant. Changing route/backgrounding invalidates comparisons; the activity stops on pause.

Each voice has two oscillators, soft shaping, two low-pass states and a short feedback delay. Delay buffers and voice state are preallocated; native audio callback makes no allocations, locks, JNI calls or logs. Output is bounded and intentionally quiet. All settings are fixed within a run. Native DSP callback work is measured with a monotonic timer; histogram bins are 5 percentage points. The report's DSP timing covers synthesis and sample writing, not the whole callback, Android mixer or output delivery. Histogram percentiles are upper bounds, and the final bin denotes >200%. A callback above its sample-time budget is a risk, not itself proof of underrun. Oboe xrun count is separately reported as a delta; unavailable counts are N/A. Zero xruns is not proof of no audible glitches. Startup is included. Live report fields are sampled independently; use stopped report. Actual output settings may differ from requests. Android route, power mode, background load and temperature can affect outcomes.

Use the same workload and settings in a subsequent browser benchmark for a fair comparison. Native stress capacity alone cannot establish that Harbour Lights or Faust will be faster. No production changes, no automatic quality reduction. Actual device measurements are required.

## Verification

Host kernel test: `c++ -std=c++17 -O2 tests/workload_test.cpp -o /tmp/orbit-oboe-test && /tmp/orbit-oboe-test`. Tests repeatability across callback chunk sizes, finite bounded and non-silent samples, both rates and several voice counts. Android build is a separate branch-only workflow. No existing Orbit CI or main deployment changes.
