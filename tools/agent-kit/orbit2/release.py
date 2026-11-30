"""Consumer-side verification of a pinned kit before loading native metadata."""
import hashlib
import json
from pathlib import Path
import re


METADATA = ("catalog.json", "connection-rules.json", "patch-contract.json",
            "patch-schema.json", "composite-templates.json")


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def verify_release(root, *, expected_commit=None):
    """Check all declared payload files and optional exact native revision.

    Checksums detect corruption and mixing of releases, not authenticity.
    Download from the trusted Orbit 2 publication source.
    """
    root = Path(root).resolve()
    manifest = json.loads((root / "manifest.json").read_text(encoding="utf-8"))
    commit = manifest.get("nativeCommit")
    build = manifest.get("nativeBuild")
    if (type(manifest.get("kitFormatVersion")) is not int
            or manifest["kitFormatVersion"] != 1
            or not isinstance(commit, str) or not re.fullmatch(r"[a-f0-9]{40}", commit)
            or not isinstance(build, str) or not re.fullmatch(r"[1-9][0-9]*", build)
            or manifest.get("kitVersion") != f"{commit}-{build}"
            or type(manifest.get("patchSchemaVersion")) is not int
            or manifest["patchSchemaVersion"] != 1
            or type(manifest.get("catalogFormatVersion")) is not int
            or manifest["catalogFormatVersion"] != 1):
        raise ValueError("Unsupported or malformed Agent Kit manifest")
    if expected_commit is not None and commit != expected_commit:
        raise ValueError("Agent Kit native commit mismatch")
    files = manifest.get("files")
    if not isinstance(files, dict) or not all("catalog/" + name in files for name in METADATA):
        raise ValueError("Incomplete Agent Kit manifest")
    for name, digest in files.items():
        relative = Path(name)
        file = root / relative
        if (relative.is_absolute() or ".." in relative.parts
                or not file.resolve().is_relative_to(root)
                or not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest)
                or not file.is_file() or sha256(file) != digest):
            raise ValueError(f"Agent Kit checksum mismatch: {name}")
    return manifest
