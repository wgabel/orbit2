"""Read-only continuous-time score projection for saved native note patterns."""
import math

from .patch import _number
from .sequencing import read_note_pattern

MAX_SLOT_VISITS = 10_000


def _range(values):
    return [min(values), max(values)] if values else None


def _summary(steps, notes, gate, velocity):
    pitches = [s.note for s in steps if isinstance(s.note, int)]
    result = {
        "noteCount": len(pitches) if notes else None,
        "pitchSlotCount": len(pitches),
        "restSlots": sum(s.note == "rest" for s in steps),
        "tieSlots": sum(s.note == "hold" for s in steps) if notes else None,
        "holdSlots": sum(s.note == "hold" for s in steps) if not notes else None,
        "distinctMidi": sorted(set(pitches)),
        "minMidi": min(pitches, default=None),
        "maxMidi": max(pitches, default=None),
        "intervals": [b - a for a, b in zip(pitches, pitches[1:])],
        "repeatedPitches": sum(a == b for a, b in zip(pitches, pitches[1:])),
        "gateFractionRange": None,
        "velocityRange": None,
        "timingOffsetRange": None,
    }
    if notes:
        populated = [s for s in steps if isinstance(s.note, int)]
        result["gateFractionRange"] = _range([
            gate if s.gate_length is None else s.gate_length for s in populated])
        result["velocityRange"] = _range([
            velocity if s.velocity is None else s.velocity for s in populated])
        result["timingOffsetRange"] = _range([s.timing_offset for s in populated])
    return result


def _window_bounds(window, period):
    if window is None:
        return 0.0, period
    start, end = window
    start, end = _number(start, "window start"), _number(end, "window end")
    if start < 0 or end <= start:
        raise ValueError("Window must satisfy 0 <= start < end")
    return start, end


def _before(a, b):
    """Half-open boundaries tolerate insignificant floating-point roundoff."""
    return a < b and not math.isclose(a, b, rel_tol=0, abs_tol=1e-10)


def _project_events(steps, duration, gate, velocity, reference, window, *, max_slot_visits=MAX_SLOT_VISITS):
    """Project ideal boundaries, not runtime samples, for an unchanged loop.

    Include earlier gates overlapping the window and anticipated next-cycle notes.
    Precompute the tie extent per populated slot so expansion stays bounded.
    """
    count = len(steps)
    start, end = window
    first_grid, last_grid = start / duration, end / duration
    if not math.isfinite(first_grid) or not math.isfinite(last_grid):
        raise ValueError("Window exceeds supported timing range")
    # At most one cycle of lookback is needed for a tied note.
    first = max(0, math.floor(first_grid) - count - 1)
    stop = math.ceil(last_grid) + 1
    visits = stop - first
    if visits > min(MAX_SLOT_VISITS, max_slot_visits):
        raise ValueError("Window exceeds 10000 expanded slot visits")
    # Beyond exact integer precision, adjacent grid positions cannot be resolved.
    if stop >= 2 ** 53:
        raise ValueError("Window exceeds exact ordinal precision")

    ties = {}
    for index, step in enumerate(steps):
        if isinstance(step.note, int):
            length = 0
            while length < count - 1 and steps[(index + length + 1) % count].note == "hold":
                length += 1
            ties[index] = length

    events = []
    for ordinal in range(first, stop):
        index = ordinal % count
        if index not in ties:
            continue
        step = steps[index]
        offset = max(0, step.timing_offset) if ordinal == 0 else step.timing_offset
        onset = (ordinal + offset) * duration
        if not _before(onset, end):
            continue
        fraction = gate if step.gate_length is None else step.gate_length
        strength = velocity if step.velocity is None else step.velocity
        gate_end = (ordinal + offset + ties[index] + fraction) * duration
        next_ordinal = ordinal + ties[index] + 1
        next_step = steps[next_ordinal % count]
        next_offset = next_step.timing_offset if isinstance(next_step.note, int) else 0
        gate_end = min(gate_end, (next_ordinal + next_offset) * duration)
        if _before(onset, start) and not _before(start, gate_end):
            continue
        raw_pitch = step.note - reference
        events.append({
            "slot": index + 1, "cycle": ordinal // count, "midi": step.note,
            "nominal": ordinal * duration, "start": onset, "end": gate_end,
            "onsetInWindow": not _before(onset, start),
            "pitchOffset": max(-60, min(60, raw_pitch)),
            "pitchOffsetClamped": abs(raw_pitch) > 60,
            "gateFraction": fraction, "velocity": strength,
            "storedOffset": step.timing_offset, "effectiveOffset": offset,
        })
    return events, visits


def analyze_note_pattern(node, *, bpm, window=None, _max_slot_visits=MAX_SLOT_VISITS):
    """Inspect one native Note Sequencer without changing it or rendering audio.

    Window coordinates use this sequencer's native unit (beats or seconds).
    None means the initial cycle. Events include earlier overlapping gates.
    This is the score/timing component of the structural report, not a patch
    validator or a claim about downstream pitch, audibility or musical quality.
    """
    steps = read_note_pattern(node)
    bpm = _number(bpm, "BPM")
    if bpm <= 0:
        raise ValueError("BPM must be positive")
    loop = bool(node.get("pattern-loop"))
    notes = bool(node.get("pattern-articulation"))
    free = bool(node.get("pattern-timing"))
    gate = node.get("pattern-gate-length")
    velocity = node.get("pattern-velocity")
    reference = int(node.get("reference-note"))
    duration = (node.get("pattern-seconds") if free else
                node.get("pattern-division") * node.get("pattern-multiplier") / 4)
    period = duration * len(steps)
    beats = period * bpm / 60 if free else period
    seconds = period if free else period * 60 / bpm
    if not math.isfinite(beats) or not math.isfinite(seconds):
        raise ValueError("Period conversion exceeds supported numeric range")
    bounds = _window_bounds(window, period)
    mode = "live" if not loop else "notes" if notes else "pitchOnly"
    status = "unsupported" if not loop else "available" if notes else "notApplicable"
    events, visits = (_project_events(steps, duration, gate, velocity, reference, bounds,
                                      max_slot_visits=_max_slot_visits)
                      if status == "available" else (None, 0))

    slots = []
    for index, step in enumerate(steps, 1):
        populated = isinstance(step.note, int)
        slots.append({
            "slot": index,
            "kind": "note" if populated else
                    "tie" if notes and step.note == "hold" else step.note,
            "midi": step.note if populated else None,
            "gateLengthOverride": step.gate_length,
            "velocityOverride": step.velocity,
            "timingOffset": step.timing_offset,
        })
    return {
        "nodeId": node.id, "mode": mode, "timingStatus": status,
        "unit": "seconds" if free else "beats", "bpm": bpm,
        "settings": {"referenceNote": reference, "initialPitch": node.get("initial-pitch"),
                     "glide": node.get("pattern-glide"), "gateFraction": gate,
                     "velocity": velocity},
        "stepLength": duration, "slotCount": len(steps),
        "period": {"native": period, "beats": beats, "seconds": seconds} if loop else None,
        "window": list(bounds) if status == "available" else None,
        "slotVisits": visits, "slots": slots,
        "summary": _summary(steps, notes, gate, velocity),
        "events": events,
    }
