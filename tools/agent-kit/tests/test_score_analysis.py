"""Structural score timing: native catalog integration and bounded projection."""
import os
import unittest

from orbit2 import Catalog, Patch, NoteStep, configure_note_pattern, analyze_note_pattern
from orbit2.score_analysis import _project_events


class ProjectionTests(unittest.TestCase):
    def assert_events(self, actual, expected):
        self.assertEqual(len(expected), len(actual))
        for event, (slot, cycle, midi, start, end, velocity) in zip(actual, expected):
            self.assertEqual((slot, cycle, midi, velocity),
                             (event["slot"], event["cycle"], event["midi"], event["velocity"]))
            self.assertAlmostEqual(start, event["start"], places=8)
            self.assertAlmostEqual(end, event["end"], places=8)

    def test_native_shifted_retrigger_and_zero_velocity(self):
        steps = [NoteStep(45, velocity=.2, timing_offset=.2),
                 NoteStep(45, velocity=0, timing_offset=-.2),
                 NoteStep("rest", timing_offset=.45),
                 NoteStep(52, velocity=.8, timing_offset=.1)]
        events, _ = _project_events(steps, 1, .5, .8, 69, (0, 4))
        self.assert_events(events, [(1, 0, 45, .2, .7, .2),
                                   (2, 0, 45, .8, 1.3, 0),
                                   (4, 0, 52, 3.1, 3.6, .8)])

    def test_native_clipped_onset_and_wrap(self):
        steps = [NoteStep(45, timing_offset=-.4), NoteStep("hold", timing_offset=.45),
                 NoteStep(52, timing_offset=-.4), NoteStep("rest")]
        events, _ = _project_events(steps, 1, .25, .8, 69, (0, 5))
        self.assert_events(events, [(1, 0, 45, 0, 1.25, .8),
                                   (3, 0, 52, 1.6, 1.85, .8),
                                   (1, 1, 45, 3.6, 4.85, .8)])

    def test_free_time_leading_hold_and_inherited_values(self):
        steps = [NoteStep("hold", velocity=.1), NoteStep(60, gate_length=.5),
                 NoteStep("hold"), NoteStep("rest")]
        events, _ = _project_events(steps, .5, .75, .6, 69, (0, 2))
        self.assert_events(events, [(2, 0, 60, .5, 1.25, .6)])
        overlap, _ = _project_events(steps, .5, .75, .6, 69, (1, 1.5))
        self.assertEqual(overlap[0]["end"], 1.25)
        self.assertFalse(overlap[0]["onsetInWindow"])
        self.assertEqual([], _project_events(steps, .5, .75, .6, 69, (1.25, 1.5))[0])

    def test_gate_truncation_pitch_clamp_and_empty_pattern(self):
        steps = [NoteStep(127, gate_length=1, timing_offset=.4),
                 NoteStep(60, timing_offset=-.4)]
        events, _ = _project_events(steps, 1, .8, .8, 0, (0, 2))
        self.assertAlmostEqual(.6, events[0]["end"])
        self.assertEqual(60, events[0]["pitchOffset"])
        self.assertTrue(events[0]["pitchOffsetClamped"])
        for note in ("rest", "hold"):
            self.assertEqual([], _project_events([NoteStep(note)], 1, .8, .8, 69, (0, 3))[0])
        with self.assertRaisesRegex(ValueError, "10000"):
            _project_events(steps, .01, .8, .8, 69, (0, 1000))


class NativeScoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.catalog = Catalog.load(os.environ["ORBIT_AGENT_KIT_DATA"])

    def setUp(self):
        self.patch = Patch.create("Score", catalog=self.catalog, tempo=96)
        self.node = self.patch.add_node("generator.note-sequencer")

    def test_native_readback_is_deterministic_and_non_mutating(self):
        self.node.set("pattern-step-64", 72)
        configure_note_pattern(self.node, [NoteStep(60), NoteStep("hold"),
                                         NoteStep("rest"), NoteStep(64, velocity=0)],
                               articulation=1, division=2, multiplier=1, timing=0)
        before = self.patch.to_dict()
        report = analyze_note_pattern(self.node, bpm=96)
        self.assertEqual(report, analyze_note_pattern(self.node, bpm=96))
        self.assertEqual(before, self.patch.to_dict())
        self.assertEqual(4, report["slotCount"])
        self.assertEqual({"native": 2, "beats": 2, "seconds": 1.25}, report["period"])
        self.assertEqual(2, report["summary"]["noteCount"])
        self.assertEqual([60, 64], report["summary"]["distinctMidi"])
        self.assertEqual(0, report["events"][-1]["velocity"])
        self.assertEqual(1, report["summary"]["tieSlots"])
        self.assertEqual(1, report["summary"]["restSlots"])

    def test_64_slot_period_and_distinct_unsupported_states(self):
        configure_note_pattern(self.node, [NoteStep(60)] * 64, articulation=1,
                               division=2, multiplier=1, timing=0)
        self.assertEqual(20, analyze_note_pattern(self.node, bpm=96)["period"]["seconds"])
        self.node.set("pattern-articulation", 0)
        pitch = analyze_note_pattern(self.node, bpm=96)
        self.assertEqual("notApplicable", pitch["timingStatus"])
        self.assertIsNone(pitch["events"])
        self.assertIsNone(pitch["summary"]["noteCount"])
        self.node.set("pattern-loop", 0)
        live = analyze_note_pattern(self.node, bpm=96)
        self.assertEqual("unsupported", live["timingStatus"])
        self.assertIsNone(live["period"])
        with self.assertRaises(ValueError):
            analyze_note_pattern(self.node, bpm=96, window=(1, 0))
        with self.assertRaises(ValueError):
            analyze_note_pattern(self.node, bpm=float("nan"))
