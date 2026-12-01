"""Small JSON command line interface for the offline Agent Kit."""
import argparse
import json
import os
from pathlib import Path

from . import Catalog, Patch, PatchValidationError, analyze_patch_file
from .patch import _decode_document


def _parser():
    parser = argparse.ArgumentParser(prog="python -m orbit2")
    parser.add_argument("--data", default=os.environ.get("ORBIT_AGENT_KIT_DATA"),
                        help="Directory containing matching native exports")
    groups = parser.add_subparsers(dest="group", required=True)
    nodes = groups.add_parser("nodes").add_subparsers(dest="action", required=True)
    nodes.add_parser("list").add_argument("--category")
    nodes.add_parser("describe").add_argument("key")
    patches = groups.add_parser("patch").add_subparsers(dest="action", required=True)
    for action in ("inspect", "validate", "layout", "analyze"):
        command = patches.add_parser(action)
        command.add_argument("file", type=Path)
        command.add_argument("--composites", action="store_true",
                             help="Opt into current composite support")
        if action == "analyze":
            command.add_argument("--settings", type=Path,
                                 help="JSON object with optional window, roles and sections")
        if action == "layout":
            command.add_argument("--graph", help="Graph ID (default: root)")
            command.add_argument("--output", type=Path, required=True,
                                 help="Destination patch, distinct from input")
    return parser


def _run(args, catalog):
    if args.group == "nodes":
        if args.action == "list":
            keys = catalog.list_nodes(category=args.category)
            available = set(catalog.list_composite_templates())
            return {"nodes": keys, "compositeTemplates": [key for key in keys if key in available]}
        return catalog.describe(args.key)

    if args.action == "analyze":
        settings = _decode_document(args.settings.read_text(encoding="utf-8-sig")) if args.settings else {}
        if not isinstance(settings, dict) or set(settings) - {"window", "roles", "sections"}:
            raise ValueError("Analysis settings must contain only window, roles and sections")
        return analyze_patch_file(args.file, catalog=catalog, **settings)

    patch = Patch.load(args.file, catalog=catalog, allow_composites=args.composites)
    if args.action == "inspect":
        return {"patch": patch.to_dict(), "graphIds": patch.list_graph_ids(),
                "offlineValidated": True, "audioVerified": False}
    if args.action == "validate":
        return {"valid": True, "errors": [], "audioVerified": False}
    if args.file.resolve() == args.output.resolve():
        raise ValueError("Layout output must differ from input")
    placed = patch.with_layout(args.graph)
    placed.save(args.output)
    return {"valid": True, "output": str(args.output), "audioVerified": False}


def main():
    parser = _parser()
    args = parser.parse_args()
    if args.data is None:
        parser.error("--data or ORBIT_AGENT_KIT_DATA is required")
    try:
        catalog = Catalog.load(args.data)
        output = _run(args, catalog)
        code = 0
    except PatchValidationError as exc:
        output = {"valid": False, "errors": [
            {"code": d.code, "path": d.path, "message": d.message}
            for d in exc.diagnostics], "audioVerified": False}
        code = 1
    except (OSError, ValueError, TypeError, KeyError) as exc:
        output = {"error": str(exc)}
        code = 2
    print(json.dumps(output, ensure_ascii=True, allow_nan=False, indent=2))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
