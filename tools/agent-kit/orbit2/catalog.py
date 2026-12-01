"""Read versioned native exports; no source code or runtime required."""
from copy import deepcopy
import json
from pathlib import Path


class Catalog:
    def __init__(self, catalog, rules, contract, templates=None):
        for data, field in ((catalog, "catalogFormatVersion"),
                            (rules, "connectionRulesFormatVersion"),
                            (contract, "patchContractFormatVersion"),
                            (contract, "patchSchemaVersion")):
            if type(data.get(field)) is not int or data[field] != 1:
                raise ValueError(f"Unsupported {field}")
        if rules["channelRule"] != "equal" or rules["topology"] != {
            "endpoints": "existing-output-to-existing-input-in-same-graph",
            "uniqueConnectionIds": True, "uniqueEndpointPairs": True,
            "allowsDependencyCycles": False,
        }:
            raise ValueError("Unsupported routing contract")
        if any(item["rule"] not in ("finite-signed", "unity-only")
               for item in rules["amounts"]):
            raise ValueError("Unsupported amount rule")
        self._nodes = deepcopy(catalog["nodes"])
        self._rules = deepcopy(rules)
        self._contract = deepcopy(contract)
        self._templates = {}
        self._release_identity = {}
        if templates is not None:
            if (not isinstance(templates, dict)
                    or type(templates.get("compositeTemplatesFormatVersion")) is not int
                    or templates["compositeTemplatesFormatVersion"] != 1
                    or type(templates.get("patchSchemaVersion")) is not int
                    or templates["patchSchemaVersion"] != contract["patchSchemaVersion"]
                    or not isinstance(templates.get("templates"), dict)):
                raise ValueError("Unsupported native composite template format")
            for key, entry in templates["templates"].items():
                definition = self._nodes.get(key)
                if (not isinstance(entry, dict) or definition is None
                        or definition["metadataStatus"] != "deferred-composite"
                        or entry.get("creationKey") != key
                        or entry.get("persistedTypeKey") != definition["persistedTypeKey"]
                        or not isinstance(entry.get("node"), dict)
                        or entry["node"].get("typeKey") != definition["persistedTypeKey"]
                        or entry["node"].get("composite") is None):
                    raise ValueError(f"Composite template does not match catalog: {key}")
            self._templates = deepcopy(templates["templates"])

    @classmethod
    def load(cls, directory, *, expected_commit=None):
        directory = Path(directory)
        manifest = directory.parent / "manifest.json"
        identity = {}
        if manifest.is_file():
            from .release import verify_release
            if directory.resolve() != (manifest.parent / "catalog").resolve():
                raise ValueError("Expected the packaged catalog directory")
            verified = verify_release(manifest.parent, expected_commit=expected_commit)
            identity = {key: verified[key] for key in ("nativeCommit", "nativeBuild")}
        elif expected_commit is not None:
            raise ValueError("A release manifest is required to verify the native commit")

        def read(name):
            return json.loads((directory / name).read_text(encoding="utf-8"))

        templates = (read("composite-templates.json")
                     if (directory / "composite-templates.json").exists() else None)
        loaded = cls(read("catalog.json"), read("connection-rules.json"),
                     read("patch-contract.json"), templates)
        loaded._release_identity = identity
        return loaded

    def list_nodes(self, category=None):
        return [key for key, entry in sorted(self._nodes.items())
                if category is None or entry["category"] == category]

    def describe(self, key):
        if key not in self._nodes:
            raise ValueError(f"Unknown node creation key: {key}")
        return deepcopy(self._nodes[key])


    def list_composite_templates(self):
        """Creation keys with an available version-matched native template."""
        return tuple(sorted(self._templates))

    def instantiate_composite(self, creation_key):
        """Return a fresh independent saved node, not an inserted patch node."""
        if creation_key not in self._templates:
            raise ValueError(f"Composite template unavailable: {creation_key}")
        from .composites import clone_template
        return clone_template(self._templates[creation_key]["node"])
