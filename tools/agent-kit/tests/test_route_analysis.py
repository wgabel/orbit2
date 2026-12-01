"""Catalog-backed structural routing checks; no audio execution."""
import importlib.util
import os
from pathlib import Path
import unittest

from orbit2 import Catalog, Patch, NoteStep, configure_note_pattern, analyze_patch, analyze_patch_file


class RoutingAnalysisTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load(os.environ["ORBIT_AGENT_KIT_DATA"])

    def setUp(self):
        self.patch = Patch.create("Routing", catalog=self.catalog)
        self.seq = self.patch.add_node("generator.note-sequencer")
        configure_note_pattern(self.seq, [NoteStep(60), NoteStep("rest")], articulation=1)
        self.voice = self.patch.add_node("generator.physical-pluck")
        self.gain = self.patch.add_node("processor.gain", gain=.5)
        self.mixer = self.patch.add_node("processor.mixer")
        self.master = self.patch.add_node("output.master")
        self.patch.modulate(self.seq, "pitch-out", self.voice, "pitch")
        self.trigger = self.patch.connect(self.seq, "trigger-out", self.voice, "trigger-in")
        self.patch.connect(self.voice, "audio-out", self.gain, "audio-in")
        self.trim = self.patch.connect(self.gain, "audio-out", self.mixer, "audio-in", amount=.2)
        self.patch.connect(self.mixer, "audio-out", self.master, "audio-in")

    def voice_path(self, report, node=None):
        node = node or self.voice
        return next(p for p in report["routes"]["graphs"][0]["audioPaths"]
                    if p["address"]["nodeId"] == node.id)

    def codes(self, report):
        return {a["code"] for a in report["advisories"]}

    def test_connected_voice_and_static_gain(self):
        before = self.patch.to_dict()
        address = {"graphId": before["rootGraph"]["id"], "nodeId": self.seq.id}
        role = {"id": "lead", "label": "Lead", "nodes": [address]}
        report = analyze_patch(self.patch, roles=[role])
        self.assertEqual(before, self.patch.to_dict())
        self.assertEqual(report, analyze_patch(self.patch, roles=[role]))
        path = self.voice_path(report)
        self.assertTrue(path["configuredAudioPath"])
        self.assertTrue(path["nonzeroAmountPath"])
        self.assertEqual(3, len(path["masterPathEdgeIds"]))
        graph = report["routes"]["graphs"][0]
        self.assertTrue(graph["articulation"][0]["configuredArticulation"])
        self.assertNotIn("missing-required-articulation-route", self.codes(report))
        gain = next(g for g in graph["gainParameters"] if g["address"]["nodeId"] == self.gain.id)
        self.assertEqual(.5, gain["baseValue"])
        self.assertEqual("Normalized", gain["unit"])
        self.assertIn(self.trim, graph["mixerInputs"][0]["connectionIds"])
        controls = report["routes"]["roles"][0]["directScoreConnections"]
        self.assertEqual(2, len(controls))
        self.assertTrue(all(c["target"]["nodeId"] == self.voice.id for c in controls))
        self.assertEqual([], report["routes"]["roles"][0]["assignedAudioSources"])

    def test_missing_and_suppressed_trigger(self):
        self.seq.set("pattern-articulation", 0)
        report = analyze_patch(self.patch)
        graph = report["routes"]["graphs"][0]
        trigger = next(e for e in graph["connections"] if e["id"] == self.trigger)
        self.assertTrue(self.patch.is_connection_active(self.trigger))
        self.assertTrue(trigger["active"])
        self.assertEqual("suppressed", trigger["sourceSignalStatus"])
        articulation = graph["articulation"][0]
        self.assertFalse(articulation["configuredArticulation"])
        self.assertEqual([self.trigger], articulation["activeConnectionIds"])
        self.assertEqual([self.trigger], articulation["suppressedConnectionIds"])
        self.assertEqual([], articulation["eligibleConnectionIds"])
        self.assertIn("missing-required-articulation-route", self.codes(report))
        self.seq.set("pattern-articulation", 1)
        restored = analyze_patch(self.patch)
        self.assertTrue(restored["routes"]["graphs"][0]["articulation"][0]["configuredArticulation"])
        self.assertNotIn("missing-required-articulation-route", self.codes(restored))
        self.patch.disconnect(self.trigger)
        self.assertIn("missing-required-articulation-route", self.codes(analyze_patch(self.patch)))
        # Pluck can instead receive independent audio excitation.
        oscillator = self.patch.add_node("generator.oscillator")
        self.patch.connect(oscillator, "signal-out", self.voice, "excitation-in")
        self.assertNotIn("missing-required-articulation-route", self.codes(analyze_patch(self.patch)))

    def test_pitch_only_suppresses_expression_not_pitch(self):
        velocity = self.patch.modulate(self.seq, "velocity-out", self.voice, "strength")
        flute = self.patch.add_node("generator.physical-flute")
        gate = self.patch.connect(self.seq, "gate-out", flute, "gate-in")
        self.seq.set("pattern-articulation", 0)
        edges = analyze_patch(self.patch)["routes"]["graphs"][0]["connections"]
        by_id = {e["id"]: e for e in edges}
        for edge_id in (velocity, gate, self.trigger):
            self.assertTrue(by_id[edge_id]["active"])
            self.assertEqual("suppressed", by_id[edge_id]["sourceSignalStatus"])
        pitch = next(e for e in edges if e["source"]["portKey"] == "pitch-out")
        self.assertEqual("notEvaluated", pitch["sourceSignalStatus"])

    def test_catalog_dormant_port_is_not_signal_suppression(self):
        oscillator = self.patch.add_node("generator.oscillator")
        edge_id = self.patch.modulate(self.seq, "pitch-out", oscillator,
                                      "pitch-offset", allow_dormant=True)
        edge = next(e for e in analyze_patch(self.patch)["routes"]["graphs"][0]["connections"]
                    if e["id"] == edge_id)
        self.assertFalse(self.patch.is_connection_active(edge_id))
        self.assertFalse(edge["active"])
        self.assertEqual("notEvaluated", edge["sourceSignalStatus"])

    def test_zero_trim_is_not_disconnection(self):
        self.patch.set_connection_amount(self.trim, 0)
        report = analyze_patch(self.patch)
        path = self.voice_path(report)
        self.assertTrue(path["configuredAudioPath"])
        self.assertFalse(path["nonzeroAmountPath"])
        self.assertIn("zero-static-trim", self.codes(report))
        self.assertEqual("unavailable", report["coverage"]["acoustic"]["status"])
        self.patch.disconnect(self.trim)
        report = analyze_patch(self.patch)
        self.assertFalse(self.voice_path(report)["configuredAudioPath"])
        self.assertIn("no-active-audio-path", self.codes(report))

    def test_parallel_branches_and_signed_amounts(self):
        extra = self.patch.add_node("processor.gain")
        self.patch.connect(self.voice, "audio-out", extra, "audio-in")
        extra_trim = self.patch.connect(extra, "audio-out", self.mixer, "audio-in", amount=-.1)
        self.patch.set_connection_amount(self.trim, 0)
        report = analyze_patch(self.patch)
        path = self.voice_path(report)
        self.assertTrue(path["nonzeroAmountPath"])
        self.assertIn(extra_trim, path["masterPathEdgeIds"])
        self.assertIn(self.trim, path["masterPathEdgeIds"])
        self.assertEqual(5, len(path["masterPathEdgeIds"]))

    def test_composite_is_partial_not_invalid(self):
        path = Path(os.environ["ORBIT_AGENT_KIT_DATA"]) / "deferred-macro-input.json"
        report = analyze_patch_file(path, catalog=self.catalog)
        self.assertTrue(report["validation"]["valid"])
        self.assertEqual("partial", report["coverage"]["route"]["status"])
        self.assertEqual("partial", report["coverage"]["balance"]["status"])
        self.assertGreater(len(report["routes"]["graphs"]), 1)
        self.assertIn("unresolved-composite-boundary", self.codes(report))

    def test_existing_two_voice_example(self):
        path = Path(__file__).resolve().parents[1] / "examples" / "generate_examples.py"
        spec = importlib.util.spec_from_file_location("kit_examples", path)
        examples = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(examples)
        _, combined = examples.phrase_checkpoints(self.catalog)
        report = analyze_patch(combined)
        graph = report["routes"]["graphs"][0]
        voices = [p for p in graph["audioPaths"] if p["typeKey"] in
                  ("generator.physical-pluck", "generator.physical-marimba")]
        self.assertEqual(2, len(voices))
        self.assertTrue(all(p["nonzeroAmountPath"] for p in voices))
        trims = {e["id"]: e["amount"] for e in graph["connections"]}
        self.assertEqual([.10, .15], sorted(trims[i] for i in graph["mixerInputs"][0]["connectionIds"]))
        self.assertNotIn("missing-required-articulation-route", self.codes(report))
