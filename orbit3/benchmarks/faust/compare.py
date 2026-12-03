"""Run paired release-mode benchmarks and reject invalid signal statistics.

Compilation, warmup and analysis are excluded from per-block DSP timings.
This is a diagnostic comparison, not a native audio callback benchmark.
"""
import json
import math
from pathlib import Path
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[2]
ARCH = Path(__file__).with_name("architecture.cpp")
RUST_ARCH = Path(__file__).with_name("rust_architecture.rs")
VOICE = Path(__file__).with_name("voice.dsp")


def run(*args):
    return subprocess.check_output(args, cwd=ROOT, text=True)


def check(result, voices):
    assert (result["voices"], result["sample_rate"], result["frames"], result["blocks"]) == (
        voices, 48000, 128, 10000
    )
    expected_rms = 0.5 / math.sqrt(2 * voices)
    assert math.isclose(result["rms"], expected_rms, rel_tol=0.03), result
    assert 0 < result["peak"] <= 0.501, result
    assert 0 < result["mean_ns"] <= result["max_ns"], result
    assert 0 <= result["p95_ns"] <= result["p99_ns"] <= result["max_ns"], result


def build_rust_voice(work):
    """Compile a single reusable Faust voice into an isolated Rust executable."""
    crate = work / "rust-voice"
    (crate / "src").mkdir(parents=True)
    (crate / "Cargo.toml").write_text(
        '[package]\nname = "faust-voice-baseline"\nversion = "0.1.0"\nedition = "2021"\n'
        '[dependencies]\nlibm = "0.2"\nnum-traits = "0.2"\nserde_json = "1"\n',
        encoding="utf-8",
    )
    run("faust", "-lang", "rust", "-rnt", "-cn", "BenchmarkVoice",
        "-a", str(RUST_ARCH), str(VOICE), "-o", str(crate / "src/main.rs"))
    subprocess.run(["cargo", "build", "--release", "--manifest-path",
                    str(crate / "Cargo.toml")], cwd=ROOT, check=True)
    return crate / "target/release/faust-voice-baseline"


def main():
    report = {"rustc": run("rustc", "--version").strip(),
              "faust": run("faust", "--version").strip(),
              "cpp": run("c++", "--version").splitlines()[0],
              "cases": []}
    subprocess.run(["cargo", "build", "--release", "-p", "orbit-core",
                    "--example", "dsp_baseline"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
        rust_voice = build_rust_voice(work)
        for voices in (1, 32):
            source = work / "workload.dsp"
            source.write_text(
                'import("stdfaust.lib");\n'
                f'process = par(i, {voices}, os.osc(220 + 17*i) * (0.5/{voices})) :> _;\n',
                encoding="utf-8",
            )
            generated = work / "generated.cpp"
            executable = work / "faust-baseline"
            run("faust", "-lang", "cpp", "-cn", "BenchmarkDSP", "-a", str(ARCH),
                str(source), "-o", str(generated))
            run("c++", "-std=c++17", "-O3", f"-DVOICE_COUNT={voices}",
                str(generated), "-o", str(executable))
            rust = json.loads(run(str(ROOT / "target/release/examples/dsp_baseline"), str(voices)))
            faust = json.loads(run(str(executable)))
            hybrid = json.loads(run(str(rust_voice), str(voices)))
            check(rust, voices)
            check(faust, voices)
            check(hybrid, voices)
            report["cases"].append({"voices": voices, "rust": rust, "faust": faust,
                                    "hybrid": hybrid,
                                    "rust_over_faust_mean": rust["mean_ns"] / faust["mean_ns"],
                                    "rust_over_hybrid_mean": rust["mean_ns"] / hybrid["mean_ns"]})
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
