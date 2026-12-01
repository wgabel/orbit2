"""Whole-patch structural reports use native catalog and graph identities."""
import hashlib
import json
import os
from pathlib import Path
import tempfile
import unittest

from orbit2 import Catalog, Patch, NoteStep, configure_note_pattern, analyze_patch, analyze_patch_file


class PatchAnalysisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load(os.environ["ORBIT_AGENT_KIT_DATA"])

    def setUp(self):
        self.patch = Patch.create("Two patterns", catalog=self.catalog, tempo=120)
        self.lead = self.patch.add_node("generator.note-sequencer")
        self.bass = self.patch.add_node("generator.note-sequencer")
        configure_note_pattern(self.lead, [NoteStep(60), NoteStep("hold"),
                                           NoteStep(64), NoteStep("rest")],
                               articulation=1, division=4, multiplier=1, timing=0,
                               gate_length=.5)
        configure_note_pattern(self.bass, [NoteStep(45, timing_offset=-.2),
                                           NoteStep("rest")], articulation=1,
                               timing=1, seconds=1, gate_length=.5)
        self.graph = self.patch.to_dict()["rootGraph"]["id"]

    def address(self, node):
        return {"graphId": self.graph, "nodeId": node.id}

    def test_independent_cycles_and_common_sections(self):
        before = self.patch.to_dict()
        default = analyze_patch(self.patch)
        self.assertEqual("perSequenceInitialCycle", default["assumptions"]["windowMode"])
        self.assertIsNone(default["assumptions"]["windowSeconds"])
        self.assertEqual([2, 2], sorted(s["period"]["seconds"] for s in default["sequences"]))
        roles = [{"id": "lead", "label": "Lead", "nodes": [self.address(self.lead)]},
                 {"id": "bass", "label": "Bass", "nodes": [self.address(self.bass)]}]
        sections = [{"id": "one", "start": 0, "end": 2},
                    {"id": "two", "start": 2, "end": 4}]
        report = analyze_patch(self.patch, window=(0, 4), roles=roles, sections=sections)
        self.assertEqual(report, analyze_patch(self.patch, window=(0, 4),
                                               roles=roles[::-1], sections=sections[::-1]))
        self.assertEqual(before, self.patch.to_dict())
        first, second = report["sections"]
        self.assertEqual({"bass": 2, "lead": 2},
                         {r["roleId"]: r["noteCount"] for r in first["roles"]})
        self.assertEqual({"bass": 1, "lead": 2},
                         {r["roleId"]: r["noteCount"] for r in second["roles"]})
        self.assertEqual(2, sum(a["code"] == "exact-phrase-repeat" for a in report["advisories"]))
        self.assertEqual("available", report["routes"]["status"])
        self.assertEqual([], report["routes"]["graphs"][0]["audioPaths"])
        self.assertEqual("unavailable", report["coverage"]["listener"]["status"])

    def test_gate_overlap_does_not_count_as_new_note(self):
        report = analyze_patch(self.patch, window=(.5, 1),
                               sections=[{"id": "tail", "start": .5, "end": 1}])
        lead = next(m for m in report["sections"][0]["sequences"]
                    if m["address"]["nodeId"] == self.lead.id)
        self.assertEqual(0, lead["noteCount"])
        self.assertAlmostEqual(.25, lead["gateOverlapSeconds"])
        self.assertIsNone(lead["midiRange"])

    def test_incomplete_roles_and_bad_settings(self):
        self.bass.set("pattern-loop", 0)
        role = {"id": "mixed", "label": "Mixed", "nodes": [
            self.address(self.lead), self.address(self.bass)]}
        report = analyze_patch(self.patch, window=(0, 2), roles=[role],
                               sections=[{"id": "one", "start": 0, "end": 2}])
        metrics = report["sections"][0]["roles"][0]
        self.assertEqual("partial", metrics["status"])
        self.assertIsNone(metrics["noteCount"])
        with self.assertRaises(ValueError):
            analyze_patch(self.patch, roles=[role, {**role, "id": "other"}])
        with self.assertRaises(ValueError):
            analyze_patch(self.patch, roles=[{**role, "nodes": [{"graphId": self.graph,
                                                                "nodeId": "missing"}]}])
        with self.assertRaises(ValueError):
            analyze_patch(self.patch, sections=[{"id": "one", "start": 0, "end": 1}])
        with self.assertRaisesRegex(ValueError, "10000"):
            analyze_patch(self.patch, window=(0, 6000))

    def test_aggregate_budget_and_float_boundary(self):
        configure_note_pattern(self.lead, [NoteStep(60)], articulation=1,
                               timing=1, seconds=.1)
        configure_note_pattern(self.bass, [NoteStep(45)], articulation=1,
                               timing=1, seconds=.1)
        with self.assertRaisesRegex(ValueError, "10000"):
            analyze_patch(self.patch, window=(0, 600))
        report = analyze_patch(self.patch, window=(0, .3))
        self.assertEqual([3, 3], [len(s["events"]) for s in report["sequences"]])

    def test_valid_missing_state_flags_default_to_false(self):
        document = self.patch.to_dict()
        for node in document["rootGraph"]["nodes"]:
            node.pop("isMuted", None)
            node.pop("isBypassed", None)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "optional-flags.json"
            path.write_text(json.dumps(document), encoding="utf-8")
            report = analyze_patch_file(path, catalog=self.catalog)
            self.assertTrue(report["validation"]["valid"])
            self.assertTrue(all(not s["isMuted"] and not s["isBypassed"]
                                for s in report["sequences"]))

    def test_raw_hash_and_validation(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "patch.json"
            self.patch.save(path)
            raw = path.read_bytes()
            report = analyze_patch_file(path, catalog=self.catalog)
            self.assertEqual(hashlib.sha256(raw).hexdigest(), report["source"]["sha256"])
            self.assertEqual("rawBytesSHA256", report["source"]["hashKind"])
            self.assertEqual("canonicalJsonSHA256", analyze_patch(self.patch)["source"]["hashKind"])
            self.assertEqual(raw, path.read_bytes())
            with self.assertRaisesRegex(ValueError, "do not match"):
                analyze_patch(self.patch, raw_bytes=b"{}")
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                analyze_patch(self.patch, raw_bytes=b'{"a":1,"a":2}')
