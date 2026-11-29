"""Executable teaching sketches, not finished or listener-approved compositions.

Run with Python 3.11+ and matching native catalog exports. No audio execution.
"""
import argparse
import hashlib
import json
from pathlib import Path

from orbit2 import Catalog, NoteStep, Patch, configure_note_pattern, read_note_pattern


# Two two-bar phrases at eighth-note resolution, A minor, 96 BPM.
# Rest slots intentionally leave room for the lower response. Both voices
# stay within the physical models' C3–C6 pitch limits.
R = NoteStep("rest")
LEAD = (
    NoteStep(69, velocity=.78), R, NoteStep(72, velocity=.64), NoteStep(71, velocity=.55),
    NoteStep(69, velocity=.72), R, NoteStep(76, velocity=.66), R,
    NoteStep(74, velocity=.65), R, NoteStep(72, velocity=.62), NoteStep(71, velocity=.52),
    NoteStep(69, velocity=.7), R, R, R,
    NoteStep(69, velocity=.76), R, NoteStep(72, velocity=.65), NoteStep(76, velocity=.72),
    NoteStep(77, velocity=.68), R, NoteStep(76, velocity=.59), R,
    NoteStep(74, velocity=.65), NoteStep(72, velocity=.55), R, NoteStep(71, velocity=.52),
    NoteStep(69, velocity=.75), R, R, R,
)
LOW = (
    NoteStep(57, velocity=.66), R, R, NoteStep(52, velocity=.45),
    R, NoteStep(57, velocity=.57), R, R,
    NoteStep(53, velocity=.6), R, R, NoteStep(55, velocity=.46),
    R, NoteStep(52, velocity=.58), R, R,
    NoteStep(57, velocity=.66), R, R, NoteStep(48, velocity=.43),
    R, NoteStep(53, velocity=.57), R, R,
    NoteStep(55, velocity=.6), R, R, NoteStep(52, velocity=.45),
    R, NoteStep(57, velocity=.62), R, R,
)


def add_voice(patch, mixer, alias, instrument, steps, trim, **parameters):
    """Use native event and expression routes, not linear frequency inputs."""
    sequence = patch.add_node("generator.note-sequencer", alias=alias + "-score")
    configure_note_pattern(sequence, steps, articulation=1, timing=0,
                           division=2, multiplier=1, reference_note=69)
    voice = patch.add_node(instrument, alias=alias, strength=0, **parameters)
    patch.modulate(sequence, "pitch-out", voice, "pitch", amount=1)
    patch.connect(sequence, "trigger-out", voice, "trigger-in")
    patch.modulate(sequence, "velocity-out", voice, "strength", amount=1)
    patch.connect(voice, "audio-out", mixer, "audio-in", amount=trim)
    assert read_note_pattern(sequence) == steps


def phrase_checkpoints(catalog):
    patch = Patch.create("Am question and answer", catalog=catalog, tempo=96)
    master = patch.add_node("output.master")
    mixer = patch.add_node("processor.mixer")
    patch.connect(mixer, "audio-out", master, "audio-in")
    add_voice(patch, mixer, "lead", "generator.physical-pluck", LEAD, .15,
              decay=.65, **{"output-gain": .5})
    # A detached snapshot of the lead is retained before contextual integration.
    lead = patch.with_layout()
    add_voice(patch, mixer, "response", "generator.physical-marimba", LOW, .10,
              decay=.35, hardness=.3, **{"output-gain": .5})
    combined = patch.with_layout()
    return lead, combined


def composite_example(catalog):
    patch = Patch.create("Independent drone template study", catalog=catalog)
    master = patch.add_node("output.master")
    mixer = patch.add_node("processor.mixer")
    patch.connect(mixer, "audio-out", master, "audio-in")
    root_id = patch.list_graph_ids()[0]
    port_id = next(p["id"] for n in patch.get_graph(root_id)["nodes"]
                   if n["id"] == mixer.id for p in n["ports"] if p["key"] == "audio-in")
    patch, first = patch.with_composite("preset.drone.layered-fifth")
    patch, second = patch.with_composite("preset.drone.layered-fifth")
    # Keep both instances independently addressable. This is a copying/routing
    # demonstration, not a recommendation to stack identical timbres.
    for node in patch.get_graph(root_id)["nodes"]:
        if node["id"] in (first, second):
            output = node["composite"]["outputs"][0]
            patch, _ = patch.with_connection(root_id, node["id"], output["id"],
                                             mixer.id, port_id, amount=.05)
            patch = patch.with_layout(node["composite"]["graph"]["id"])
    return patch.with_layout()


def generate(data, output):
    catalog = Catalog.load(data)
    output = Path(output)
    output.mkdir(parents=True, exist_ok=True)
    solo, combined = phrase_checkpoints(catalog)
    examples = (("lead-checkpoint", solo), ("two-voice-phrase", combined),
                ("composite-study", composite_example(catalog)))
    report = {"scope": "teaching sketches; not a whole-piece trial",
              "nativeMetadataSha256": {
                  name: hashlib.sha256((Path(data) / name).read_bytes()).hexdigest()
                  for name in ("catalog.json", "connection-rules.json", "patch-contract.json",
                               "composite-templates.json")},
              "examples": []}
    for name, patch in examples:
        file = output / (name + ".orbit2.json")
        patch.save(file)
        restored = Patch.load(file, catalog=catalog, allow_composites=True)
        if restored.to_dict() != patch.to_dict():
            raise ValueError(f"Round trip lost data: {name}")
        report["examples"].append({
            "file": file.name, "sha256": hashlib.sha256(file.read_bytes()).hexdigest(),
            "offlineValidation": "pass", "nativeImport": "unavailable",
            "acoustic": "unavailable", "listener": "unavailable",
            "duration": "32 eighth-note slots, 10 seconds per loop; manual stop"
            if name != "composite-study" else "continuous; manual stop",
        })
    (output / "evidence.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(generate(args.data, args.output), indent=2))
