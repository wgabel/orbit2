"""Exercise the actual ZIP from a clean extracted directory, outside the checkout."""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from zipfile import ZipFile


def smoke(publication, commit, build, examples_output):
    publication = Path(publication).resolve()
    examples_output = Path(examples_output).resolve()
    pointer = json.loads((publication / "latest.json").read_text(encoding="utf-8"))
    import hashlib
    archive = publication / pointer["archive"]
    if (pointer["nativeCommit"] != commit or pointer["nativeBuild"] != build
            or pointer["kitVersion"] != f"{commit}-{build}"
            or hashlib.sha256(archive.read_bytes()).hexdigest() != pointer["sha256"]):
        raise ValueError("Publication pointer mismatch")
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        with ZipFile(archive) as zip_file:
            zip_file.extractall(root)
        env = os.environ.copy()
        env.pop("ORBIT_AGENT_KIT_DATA", None)
        env["PYTHONPATH"] = str(root)
        env["PYTHONNOUSERSITE"] = "1"

        def run(*args, expected=0):
            result = subprocess.run([sys.executable, "-s", *args], cwd=root,
                                    env=env, capture_output=True, text=True, check=False)
            if result.returncode != expected:
                raise RuntimeError(result.stdout + result.stderr)
            return result.stdout

        run("-c", "from orbit2 import Catalog; import sys; "
            "Catalog.load('catalog', expected_commit=sys.argv[1])", commit)
        wrong_commit = "0" * 40 if commit != "0" * 40 else "1" * 40
        result = subprocess.run([sys.executable, "-s", "-c",
                                 "from orbit2 import Catalog; import sys; "
                                 "Catalog.load('catalog', expected_commit=sys.argv[1])",
                                 wrong_commit], cwd=root, env=env, capture_output=True, text=True)
        if result.returncode == 0 or "native commit mismatch" not in result.stderr:
            raise RuntimeError("Mismatched native revision was not rejected")
        discovery = json.loads(run("-m", "orbit2", "--data", "catalog", "nodes", "list"))
        if "generator.note-sequencer" not in discovery["nodes"]:
            raise ValueError("Packaged catalog is incomplete")
        run("examples/generate_examples.py", "--data", "catalog", "--output", str(examples_output))
        for name in ("lead-checkpoint", "two-voice-phrase", "composite-study"):
            run("-m", "orbit2", "--data", "catalog", "patch", "validate",
                str(examples_output / (name + ".orbit2.json")), "--composites")
        metadata = root / "catalog/catalog.json"
        metadata.write_bytes(metadata.read_bytes() + b"\n")
        rejection = json.loads(run("-m", "orbit2", "--data", "catalog",
                                   "nodes", "list", expected=2))
        if "checksum mismatch" not in rejection["error"]:
            raise ValueError("Modified metadata was not rejected")
    print("Agent Kit clean extraction, examples and mismatch rejection passed.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--publication", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--build", required=True)
    parser.add_argument("--examples-output", type=Path, required=True)
    args = parser.parse_args()
    smoke(args.publication, args.commit, args.build, args.examples_output)
