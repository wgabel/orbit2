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


def main():
    report = {"rustc": run("rustc", "--version").strip(),
              "faust": run("faust", "--version").strip(),
              "cpp": run("c++", "--version").splitlines()[0],
              "cases": []}
    subprocess.run(["cargo", "build", "--release", "-p", "orbit-core",
                    "--example", "dsp_baseline"], cwd=ROOT, check=True)
    with tempfile.TemporaryDirectory() as directory:
        work = Path(directory)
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
            check(rust, voices)
            check(faust, voices)
            report["cases"].append({"voices": voices, "rust": rust, "faust": faust,
                                    "rust_over_faust_mean": rust["mean_ns"] / faust["mean_ns"]})
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
