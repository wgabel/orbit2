"""Exercise the actual Python CLI with native-generated metadata."""
from copy import deepcopy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from orbit2 import Catalog, Patch


class CliTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = Path(os.environ["ORBIT_AGENT_KIT_DATA"])
        cls.catalog = Catalog.load(cls.data)

    def cli(self, *args, expected=0):
        result = subprocess.run([sys.executable, "-m", "orbit2", "--data", str(self.data),
                                 *map(str, args)], capture_output=True, text=True,
                                encoding="utf-8", check=False)
        self.assertEqual(expected, result.returncode, result.stdout + result.stderr)
        return json.loads(result.stdout)

    def test_discovery_inspection_and_validation(self):
        result = self.cli("nodes", "list")
        self.assertEqual(self.catalog.list_nodes(), result["nodes"])
        self.assertEqual(list(self.catalog.list_composite_templates()), result["compositeTemplates"])
        self.assertEqual(self.catalog.describe("generator.oscillator"),
                         self.cli("nodes", "describe", "generator.oscillator"))
        self.assertIn("error", self.cli("nodes", "describe", "missing", expected=2))
        source = self.data / "valid-leaf.json"
        original = json.loads(source.read_text())
        result = self.cli("patch", "inspect", source)
        self.assertEqual(original, result["patch"])
        self.assertFalse(result["audioVerified"])
        self.assertTrue(self.cli("patch", "validate", source)["valid"])
        result = self.cli("patch", "validate", self.data / "invalid-version.json", expected=1)
        self.assertFalse(result["valid"])
        self.assertIn("schema-version", {item["code"] for item in result["errors"]})
        composite = self.data / "deferred-macro-input.json"
        self.assertFalse(self.cli("patch", "validate", composite, expected=1)["valid"])
        self.assertTrue(self.cli("patch", "validate", composite, "--composites")["valid"])

    def test_analysis_cli_hash_and_read_only_composite(self):
        import hashlib
        source = self.data / "valid-leaf.json"
        raw = source.read_bytes()
        first = self.cli("patch", "analyze", source)
        self.assertEqual(first, self.cli("patch", "analyze", source))
        self.assertEqual(hashlib.sha256(raw).hexdigest(), first["source"]["sha256"])
        self.assertEqual(raw, source.read_bytes())
        self.assertEqual("unavailable", first["coverage"]["acoustic"]["status"])
        composite = self.cli("patch", "analyze", self.data / "deferred-macro-input.json")
        self.assertTrue(composite["validation"]["valid"])
        self.assertEqual("partial", composite["routes"]["status"])
        with tempfile.TemporaryDirectory() as directory:
            settings = Path(directory) / "analysis.json"
            settings.write_text(json.dumps({"window": [0, 1], "sections": [
                {"id": "intro", "start": 0, "end": 1}]}), encoding="utf-8")
            selected = self.cli("patch", "analyze", source, "--settings", settings)
            self.assertEqual([0, 1], selected["assumptions"]["windowSeconds"])
            self.assertEqual("intro", selected["sections"][0]["id"])
            settings.write_text(json.dumps({"unknown": 1}), encoding="utf-8")
            self.assertIn("error", self.cli("patch", "analyze", source, "--settings",
                                           settings, expected=2))
        invalid = self.cli("patch", "analyze", self.data / "invalid-version.json", expected=1)
        self.assertFalse(invalid["valid"])

    def test_explicit_layout_is_deterministic_and_preserves_nonlayout_fields(self):
        source = self.data / "valid-leaf.json"
        original_bytes = source.read_bytes()
        original = json.loads(original_bytes)
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "placed.json"
            self.cli("patch", "layout", source, "--output", output)
            placed = json.loads(output.read_text())
            self.assertEqual(original_bytes, source.read_bytes())
            self.assertEqual({k: v for k, v in original.items() if k != "canvasLayouts"},
                             {k: v for k, v in placed.items() if k != "canvasLayouts"})
            positions = {p["nodeId"]: p for p in placed["canvasLayouts"][0]["positions"]}
            edge = placed["rootGraph"]["connections"][0]
            self.assertLess(positions[edge["source"]["nodeId"]]["x"],
                            positions[edge["destination"]["nodeId"]]["x"])
            self.cli("patch", "layout", source, "--output", output)
            self.assertEqual(placed, json.loads(output.read_text()))
            self.cli("patch", "layout", source, "--output", source, expected=2)
            self.assertEqual(original_bytes, source.read_bytes())
            self.assertTrue(self.cli("patch", "validate", output)["valid"])

    def test_child_layout_preserves_parent_and_includes_racks(self):
        source = self.data / "deferred-macro-input.json"
        patch = Patch.load(source, catalog=self.catalog, allow_composites=True)
        original = patch.to_dict()
        composite = original["rootGraph"]["nodes"][0]["composite"]
        child = composite["graph"]
        result = patch.with_layout(child["id"])
        placed = result.to_dict()
        self.assertEqual(original, patch.to_dict())
        self.assertEqual(original["rootGraph"], placed["rootGraph"])
        self.assertEqual(original["canvasLayouts"], placed["canvasLayouts"][:-1])
        layout = placed["canvasLayouts"][-1]
        self.assertEqual(child["id"], layout["graphId"])
        self.assertEqual({composite["inputRackId"], composite["outputRackId"],
                          *(n["id"] for n in child["nodes"])},
                         {p["nodeId"] for p in layout["positions"]})
        self.assertTrue(result.validate().is_valid)
        self.assertEqual(placed, result.with_layout(child["id"]).to_dict())
        with self.assertRaises(KeyError):
            patch.with_layout("missing")
