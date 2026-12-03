"""Stage a combined Pages tree; never deploy or modify either input tree."""
import argparse
import hashlib
from pathlib import Path
import shutil
import tempfile


def inventory(root: Path) -> dict[str, str]:
    """Hash regular files; reject links and special files before copying."""
    if not root.is_dir() or root.is_symlink():
        raise ValueError(f"Expected a regular directory: {root}")
    result = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError(f"Symlink not permitted: {path}")
        if path.is_file():
            with path.open("rb") as stream:
                result[path.relative_to(root).as_posix()] = hashlib.file_digest(
                    stream, "sha256"
                ).hexdigest()
        elif not path.is_dir():
            raise ValueError(f"Unexpected filesystem entry: {path}")
    return result


def assemble(orbit2: Path, orbit3: Path, destination: Path) -> None:
    """Copy verified input bytes into a fresh output; reserve only orbit3/.

    The caller must supply the trusted, complete Orbit 2 publication, not
    source code or a crawl. No network, credentials or deployment privileges.
    A collision, invalid input, or existing destination fails closed.
    """
    for root in (orbit2, orbit3, destination):
        if root.is_symlink():
            raise ValueError(f"Symlink not permitted: {root}")
    orbit2, orbit3, destination = (
        path.resolve() for path in (orbit2, orbit3, destination)
    )
    if destination.exists() or destination in (orbit2, orbit3):
        raise ValueError("Destination must not exist")
    if orbit2 in destination.parents or orbit3 in destination.parents:
        raise ValueError("Destination must be outside both input trees")
    if orbit2 in orbit3.parents or orbit3 in orbit2.parents:
        raise ValueError("Input trees must be separate")
    old = inventory(orbit2)
    beta = inventory(orbit3)
    if "index.html" not in old or "build-manifest.json" not in old:
        raise ValueError("Missing Orbit 2 published entry or build manifest")
    if (orbit2 / "orbit3").exists():
        raise ValueError("Reserved orbit3 path already exists in Orbit 2 input")
    if "index.html" not in beta or not any(p.startswith("assets/") for p in beta):
        raise ValueError("Missing Orbit 3 published entry or assets")
    if not destination.parent.is_dir():
        raise ValueError("Destination parent must exist")

    with tempfile.TemporaryDirectory(dir=destination.parent) as temp:
        staged = Path(temp) / "site"
        shutil.copytree(orbit2, staged)
        shutil.copytree(orbit3, staged / "orbit3")
        expected = old | {f"orbit3/{name}": digest for name, digest in beta.items()}
        if inventory(staged) != expected:
            raise ValueError("Combined site does not preserve exact input bytes")
        if destination.exists():
            raise ValueError("Destination appeared during assembly")
        staged.rename(destination)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("orbit2", type=Path)
    parser.add_argument("orbit3", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    assemble(args.orbit2, args.orbit3, args.destination)
    print(f"Verified combined site: {args.destination}")


if __name__ == "__main__":
    main()
