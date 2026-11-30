"""7.8-S1: same-agent composition pilot, not an independent-agent comparison.

Use matching native exports and the existing Python library. No audio execution.
The scores are authored for this pilot; checkpoint execution times are not agent
generation times. Native import is checked separately by the calling CI job.
"""
import argparse
import hashlib
import json
import random
from pathlib import Path
from time import perf_counter

from orbit2 import Catalog, NoteStep, Patch, configure_note_pattern, read_note_pattern

TEMPO = 96
SETTINGS = dict(articulation=1, timing=0, division=2, multiplier=1, reference_note=69)
# The same small physical-model palette and initial trims for both arms.
VOICES = {
    "lead": ("generator.physical-pluck", .15, {"decay": .65, "output-gain": .5}),
    "answer": ("generator.physical-marimba", .10,
               {"decay": .35, "hardness": .3, "output-gain": .5}),
    "pulse": ("generator.physical-pluck", .08, {"decay": .35, "output-gain": .5}),
}

# Each row is one bar, eight eighth-note slots. Dot is an explicit rest.
BASELINE = {
    "lead": (
        "69 . 72 76 . 74 72 .", "71 . 69 . 67 69 . .",
        "72 . 76 77 76 . 74 .", "71 72 . 69 . . 67 .",
        "76 . 79 77 . 76 74 .", "72 . 71 74 76 . 79 .",
        "77 76 . 74 72 . 71 .", "69 . 72 71 69 . . .",
    ),
    "answer": (
        "57 . . . 52 . 55 .", "53 . 57 . . . 55 .",
        "48 . . 55 60 . . .", "55 . 59 . 52 . . 55",
        "53 . . 57 . 60 . .", "48 . 55 . 60 . . 55",
        "52 . . 56 . 59 . .", "57 . . . 57 . . .",
    ),
    "pulse": (
        ". . 64 . . 60 . .", ". 65 . . . 60 . 62",
        ". . 64 . . 67 . .", ". 62 . . 59 . 64 .",
        ". 65 . 69 . . 64 .", ". . 67 . 64 . 60 .",
        ". 64 . . 68 . 71 .", ". . 64 . 60 . . .",
    ),
}

# The incremental arm develops an E-A-C question and lower replies; the third
# role stays sparse until the development. The early checkpoint is two bars.
INCREMENTAL = {
    "lead": (
        "76 . 69 72 . 71 . 69", ". 72 . 74 76 . . .",
        "77 . 72 76 . 74 . 72", "71 . 67 69 . . 71 .",
        "79 76 . 74 . 76 77 .", "76 . 72 74 . 71 72 .",
        "71 . 74 76 . 74 71 .", "69 . 72 . 69 . . .",
    ),
    "answer": (
        "57 . . . 60 . . .", "53 . 57 . . . 64 .",
        "53 . . 57 . 60 . .", "55 . . . 52 . 56 .",
        "48 . 55 . . . 60 .", "57 . . 52 . 55 . .",
        "52 . . 56 . 59 . .", "57 . . . 57 . . .",
    ),
    "pulse": (
        ". 64 . . . . 60 .", ". . 65 . . 64 . .",
        ". 65 . . 69 . . .", ". . 62 . . 64 . .",
        ". 67 . 64 . 62 . 64", ". . 60 . 64 . 67 .",
        ". 68 . . 64 . 68 .", ". . 64 . 60 . . .",
    ),
}


def score(bars, role):
    accents = {"lead": (.76, .60, .67, .56),
               "answer": (.66, .48, .57, .46),
               "pulse": (.48, .41, .53, .44)}[role]
    result = []
    for bar in bars:
        slots = bar.split()
        if len(slots) != 8:
            raise ValueError(f"{role}: expected eight slots per bar")
        for index, value in enumerate(slots):
            if value == ".":
                result.append(NoteStep("rest"))
            else:
                note = int(value)
                if not 48 <= note <= 84:
                    raise ValueError(f"{role}: outside physical-model C3-C6 range")
                result.append(NoteStep(note, velocity=accents[index % 4]))
    return tuple(result)


def new_patch(catalog):
    patch = Patch.create("Chamber miniature", catalog=catalog, tempo=TEMPO)
    master = patch.add_node("output.master")
    mixer = patch.add_node("processor.mixer")
    patch.connect(mixer, "audio-out", master, "audio-in")
    return patch, mixer


def add_role(patch, mixer, role, steps):
    instrument, trim, parameters = VOICES[role]
    sequence = patch.add_node("generator.note-sequencer", alias=role + "-score")
    configure_note_pattern(sequence, steps, **SETTINGS)
    voice = patch.add_node(instrument, alias=role, strength=0, **parameters)
    patch.modulate(sequence, "pitch-out", voice, "pitch", amount=1)
    patch.connect(sequence, "trigger-out", voice, "trigger-in")
    patch.modulate(sequence, "velocity-out", voice, "strength", amount=1)
    patch.connect(voice, "audio-out", mixer, "audio-in", amount=trim)


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def save_checked(patch, catalog, output, name, expected):
    # Layout returns a detached snapshot. The working patch retains its handles.
    snapshot = patch.with_layout()
    snapshot.validate().raise_for_errors()
    path = output / (name + ".orbit2.json")
    snapshot.save(path)
    restored = Patch.load(path, catalog=catalog)
    if restored.to_dict() != snapshot.to_dict():
        raise ValueError(f"Native JSON round trip changed {name}")
    # Aliases are script-only. Verify the actual saved sequencer identities.
    for role, steps in expected.items():
        sequence_id = patch.get_node(role + "-score").id
        if read_note_pattern(restored.get_node_by_id(sequence_id)) != steps:
            raise ValueError(f"Saved score changed: {name}/{role}")
    return {"file": str(path.relative_to(output.parent)),
            "sha256": digest(path), "offlineValidation": "pass",
            "nativeImport": "not-run", "acoustic": "unavailable",
            "listener": "unavailable", "roles": list(expected)}


def baseline(catalog, output, label):
    started = perf_counter()
    patch, mixer = new_patch(catalog)
    scores = {role: score(bars, role) for role, bars in BASELINE.items()}
    for role, steps in scores.items():
        add_role(patch, mixer, role, steps)
    result = save_checked(patch, catalog, output, label, scores)
    return result, scores, perf_counter() - started


def incremental(catalog, output, label, checkpoint_dir):
    started = perf_counter()
    scores = {role: score(bars, role) for role, bars in INCREMENTAL.items()}
    early = {role: steps[:16] for role, steps in scores.items()}
    patch, mixer = new_patch(catalog)
    checkpoints = []
    add_role(patch, mixer, "lead", early["lead"])
    checkpoints.append(save_checked(patch, catalog, checkpoint_dir, "lead",
                                    {"lead": early["lead"]}))
    solo, solo_mixer = new_patch(catalog)
    add_role(solo, solo_mixer, "answer", early["answer"])
    checkpoints.append(save_checked(solo, catalog, checkpoint_dir, "answer",
                                    {"answer": early["answer"]}))
    add_role(patch, mixer, "answer", early["answer"])
    checkpoints.append(save_checked(patch, catalog, checkpoint_dir, "early-duet",
                                    {role: early[role] for role in ("lead", "answer")}))
    solo, solo_mixer = new_patch(catalog)
    add_role(solo, solo_mixer, "pulse", early["pulse"])
    checkpoints.append(save_checked(solo, catalog, checkpoint_dir, "pulse",
                                    {"pulse": early["pulse"]}))
    add_role(patch, mixer, "pulse", early["pulse"])
    # Extend the actual integrated graph, preserving the existing identities.
    for role, steps in scores.items():
        configure_note_pattern(patch.get_node(role + "-score"), steps, **SETTINGS)
    result = save_checked(patch, catalog, output, label, scores)
    return result, scores, checkpoints, perf_counter() - started


def audit(scores):
    """Compact factual score summary, not an acoustic or quality score."""
    result = {}
    for role, steps in scores.items():
        if len(steps) != 64:
            raise ValueError(f"{role}: expected 64 slots")
        bars = [steps[i:i + 8] for i in range(0, 64, 8)]
        notes = [step.note for step in steps if isinstance(step.note, int)]
        result[role] = {"onsetsPerBar": [
            sum(isinstance(step.note, int) for step in bar) for bar in bars],
            "midiRange": [min(notes), max(notes)],
            "restSlots": sum(step.note == "rest" for step in steps)}
    return result


def generate(data, output, commit, build):
    catalog = Catalog.load(data)
    candidates = output / "listen"
    checkpoints = output / "checkpoints"
    candidates.mkdir(parents=True, exist_ok=False)
    checkpoints.mkdir()
    labels = ["candidate-1", "candidate-2"]
    random.SystemRandom().shuffle(labels)
    a, score_a, seconds_a = baseline(catalog, candidates, labels[0])
    b, score_b, stages, seconds_b = incremental(catalog, candidates, labels[1], checkpoints)
    report = {
        "scope": "same-agent scripted pilot; both scores pre-authored; not controlled",
        "nativeCommit": commit, "nativeBuild": build,
        "nativeMetadataSha256": {
            name: digest(data / name) for name in
            ("catalog.json", "connection-rules.json", "patch-contract.json",
             "composite-templates.json")},
        "duration": "64 eighth notes at 96 BPM; 20 seconds per loop; manual stop",
        "agentGenerationTime": "unavailable", "agentTokens": "unavailable",
        "scriptExecutionSeconds": {"baseline": seconds_a, "incremental": seconds_b},
        "baseline": {"candidate": a, "scoreAudit": audit(score_a),
                     "explicitCheckpointChecks": 1},
        "incremental": {"candidate": b, "scoreAudit": audit(score_b),
                        "checkpoints": stages, "explicitCheckpointChecks": len(stages) + 1},
        "limitations": [
            "The same agent authored both scores; checkpoints are scripted, not independent creative decisions.",
            "Only explicit checkpoint checks are counted, not internal library validation calls.",
            "No audio samples or listener ratings; relative trims are not measured headroom.",
            "Checkpoint solos have separate graph identities; the integrated duet retains its lead identity.",
        ],
    }
    (output / "evidence.json").write_text(json.dumps(report, indent=2) + "\n", encoding="utf-8")
    (output / "LISTEN.txt").write_text(
        "Open only the two files in listen/. Reset transport before each. "
        "Listen at a low, comparable level for one 20-second cycle; stop manually. "
        "Compare motif/development, interplay, timbre, balance and unwanted gaps. "
        "Do not open evidence.json until after rating; it contains the arm mapping.\n",
        encoding="utf-8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--commit", required=True)
    parser.add_argument("--build", required=True)
    args = parser.parse_args()
    generate(args.data, args.output, args.commit, args.build)
