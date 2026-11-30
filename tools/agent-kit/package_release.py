"""Build the versioned consumer archive from the exact checkout and native exports."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

from orbit2 import Catalog
from orbit2.release import METADATA, sha256, verify_release

ROOT = Path(__file__).resolve().parents[2]
KIT = ROOT / "tools/agent-kit"
DOCS = (
    "docs/core/agent-kit-quickstart.md",
    "docs/core/agent-kit.md",
    "docs/agents/music-instructions.md",
    "docs/agents/sound-design-instructions.md",
    "docs/examples/README.md",
    "docs/examples/production-workflow.md",
    "docs/examples/incremental-composition-and-analysis.md",
    "docs/examples/musical-composition-validation.md",
    "docs/examples/compositional-development.md",
    "docs/examples/music-theory-and-sound-design.md",
    "docs/examples/harmony-scales-and-temperament.md",
    "docs/examples/classical-composition-and-melody.md",
    "docs/examples/instrument-recipes.md",
    "docs/examples/synthesizer-patch-recipes.md",
    "docs/examples/foundations/catalogue.md",
    "docs/examples/foundations/breathing-harmonic-drone.md",
    "docs/examples/foundations/bass-lab-ii.md",
    "docs/examples/foundations/waveform-layer-labs.md",
    "docs/instruments/note-sequencer.md",
    "docs/instruments/pitch-control.md",
    "docs/audio/envelopes.md",
)
START = """Orbit 2 offline Agent Kit (Python 3.11+)
Extract the ZIP into a new directory and open a terminal there.
  python -m orbit2 --data catalog nodes list
  python -m orbit2 --data catalog nodes describe generator.note-sequencer
  python -m orbit2 --data catalog patch validate my-patch.json --composites
  python examples/generate_examples.py --data catalog --output generated-examples
For the example script set PYTHONPATH to the extracted directory first.
Read docs/core/agent-kit-quickstart.md and manifest.json.
No .NET, browser, pip install, or internet is needed to generate patches.
Native playback and listener evaluation remain separate.
"""


def stage_docs(root, commit):
    # Keep packaged relative documentation links; point omitted repository files
    # at the exact source revision, never at moving main.
    included = set(DOCS)
    pattern = re.compile(r"\]\(([^\s)]+)\)")
    for name in DOCS:
        source = ROOT / name

        def link(match):
            target = match.group(1)
            if target.startswith(("#", "http:", "https:", "mailto:")):
                return match.group(0)
            relative, separator, anchor = target.partition("#")
            resolved = (source.parent / relative).resolve()
            if not resolved.is_relative_to(ROOT):
                return match.group(0)
            dest = resolved.relative_to(ROOT).as_posix()
            if dest in included:
                return match.group(0)
            if dest == "tools/agent-kit/examples/generate_examples.py":
                return "](../../examples/generate_examples.py" + separator + anchor + ")"
            return "](https://github.com/wgabel/orbit2/blob/" + commit + "/" + dest + separator + anchor + ")"

        target = root / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(pattern.sub(link, source.read_text(encoding="utf-8")), encoding="utf-8")


def build(data, output, commit, build_number):
    if not re.fullmatch(r"[a-f0-9]{40}", commit) or not re.fullmatch(r"[1-9][0-9]*", build_number):
        raise ValueError("Expected full native commit and positive build number")
    actual = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    if actual != commit:
        raise ValueError("Package revision differs from checkout")
    Catalog.load(data)
    output.mkdir(parents=True, exist_ok=True)
    version = f"{commit}-{build_number}"
    filename = f"orbit2-agent-kit-{version}.zip"
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        (root / "catalog").mkdir()
        for name in METADATA:
            shutil.copyfile(data / name, root / "catalog" / name)
        shutil.copytree(KIT / "orbit2", root / "orbit2", ignore=shutil.ignore_patterns("__pycache__", "*.pyc"))
        (root / "examples").mkdir()
        shutil.copyfile(KIT / "examples/generate_examples.py", root / "examples/generate_examples.py")
        stage_docs(root, commit)
        (root / "START.txt").write_text(START, encoding="utf-8")
        files = {path.relative_to(root).as_posix(): sha256(path)
                 for path in sorted(root.rglob("*")) if path.is_file()}
        manifest = {"kitFormatVersion": 1, "kitVersion": version, "nativeCommit": commit,
                    "nativeBuild": build_number, "patchSchemaVersion": 1,
                    "catalogFormatVersion": 1, "files": files}
        (root / "manifest.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n",
                                            encoding="utf-8")
        verify_release(root, expected_commit=commit)
        archive = output / filename
        with ZipFile(archive, "w", compression=ZIP_DEFLATED, compresslevel=9) as zip_file:
            for path in sorted(root.rglob("*")):
                if path.is_file():
                    entry = ZipInfo(path.relative_to(root).as_posix())
                    entry.compress_type = ZIP_DEFLATED
                    entry.external_attr = 0o100644 << 16
                    zip_file.writestr(entry, path.read_bytes(), compresslevel=9)
    pointer = {"kitVersion": version, "nativeCommit": commit, "nativeBuild": build_number,
               "archive": filename, "sha256": sha256(archive),
               "pinnedUrl": f"https://github.com/wgabel/orbit2/releases/download/agent-kit-{version}/{filename}"}
    (output / "latest.json").write_text(json.dumps(pointer, indent=2) + "\n", encoding="utf-8")
    print(archive)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--build", required=True)
    args = parser.parse_args()
    build(args.data, args.output, args.commit, args.build)
