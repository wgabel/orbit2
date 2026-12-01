"""Versioned, read-only structural patch reports (no audio rendering)."""
from collections import defaultdict
import hashlib
import json
import math
from pathlib import Path

from .composites import walk_graphs
from .route_analysis import inspect_routes
from .patch import Node, Patch, _decode_document, _number
from .score_analysis import MAX_SLOT_VISITS, _before, _range, _window_bounds, analyze_note_pattern


def _canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"),
                      ensure_ascii=True, allow_nan=False).encode("utf-8")


def _digest(data):
    return hashlib.sha256(data).hexdigest()


def _status(status, reason):
    return {"status": status, "reason": reason}


def _address(graph, node):
    return {"graphId": graph["id"], "nodeId": node["id"]}


def _address_key(address):
    return address["graphId"].lower(), address["nodeId"].lower()


def _label(value, name):
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"{name} must be a nonempty string")
    return value


def _records(value, name):
    if not isinstance(value, (tuple, list)) or any(not isinstance(x, dict) for x in value):
        raise ValueError(f"{name} must be an array of objects")
    return value


def _roles(records, addresses):
    roles, ids, assigned = [], set(), set()
    for record in _records(records, "roles"):
        if set(record) != {"id", "label", "nodes"}:
            raise ValueError("Role requires id, label and nodes")
        role_id = _label(record["id"], "Role ID")
        if role_id in ids:
            raise ValueError(f"Duplicate role ID: {role_id}")
        ids.add(role_id)
        nodes = []
        for address in _records(record["nodes"], "role nodes"):
            if set(address) != {"graphId", "nodeId"}:
                raise ValueError("Role node requires graphId and nodeId")
            key = tuple(_label(address[k], k).lower() for k in ("graphId", "nodeId"))
            if key not in addresses:
                raise ValueError(f"Unknown role node: {address}")
            if key in assigned:
                raise ValueError(f"Ambiguous role ownership: {address}")
            assigned.add(key)
            nodes.append(addresses[key])
        if not nodes:
            raise ValueError("Role must assign at least one node")
        roles.append({"id": role_id, "label": _label(record["label"], "Role label"),
                      "nodes": sorted(nodes, key=_address_key)})
    return sorted(roles, key=lambda x: x["id"])


def _sections(records, window):
    sections, ids = [], set()
    for record in _records(records, "sections"):
        if set(record) != {"id", "start", "end"}:
            raise ValueError("Section requires id, start and end")
        section_id = _label(record["id"], "Section ID")
        if section_id in ids:
            raise ValueError(f"Duplicate section ID: {section_id}")
        ids.add(section_id)
        if window is None:
            raise ValueError("Sections require an explicit common window in seconds")
        start, end = _window_bounds((record["start"], record["end"]), 0)
        if start < window[0] or end > window[1]:
            raise ValueError("Section must be contained in the common window")
        sections.append({"id": section_id, "start": start, "end": end})
    # Bound pairwise phrase comparisons and repeated section scans.
    if len(sections) > 64:
        raise ValueError("At most 64 sections are supported")
    return sorted(sections, key=lambda x: (x["start"], x["end"], x["id"]))


def _seconds_per_unit(sequence):
    return 1 if sequence["unit"] == "seconds" else 60 / sequence["bpm"]


def _section_metrics(sequence, section):
    if sequence["events"] is None:
        return {"address": sequence["address"], "status": sequence["timingStatus"],
                "noteCount": None, "gateOverlapSeconds": None, "midiRange": None}
    scale = _seconds_per_unit(sequence)
    start, end = section["start"] / scale, section["end"] / scale
    events = sequence["events"]
    onsets = [e for e in events if not _before(e["start"], start) and _before(e["start"], end)]
    overlap = sum(max(0, min(e["end"], end) - max(e["start"], start)) for e in events)
    return {"address": sequence["address"], "status": "available",
            "noteCount": len(onsets), "gateOverlapSeconds": overlap * scale,
            "midiRange": _range([e["midi"] for e in onsets])}


def _role_metrics(role, metrics):
    known = [metrics[_address_key(node)] for node in role["nodes"]
             if _address_key(node) in metrics]
    complete = (len(known) == len(role["nodes"]) and
                all(m["status"] == "available" for m in known))
    available = [m for m in known if m["status"] == "available"]
    return {
        "roleId": role["id"],
        "status": "available" if complete else "partial" if available else "unavailable",
        "noteCount": sum(m["noteCount"] for m in available) if complete else None,
        "gateOverlapSeconds": sum(m["gateOverlapSeconds"] for m in available) if complete else None,
        "midiRange": _range([p for m in available for p in (m["midiRange"] or [])])
                     if complete else None,
        "knownSequences": [m["address"] for m in known],
    }


def _phrases(sequence, sections, remaining):
    """Compare nominal score tokens only for equal, grid-aligned sections."""
    if sequence["timingStatus"] != "available" or len(sections) < 2:
        return [], 0
    grid_seconds = sequence["stepLength"] * _seconds_per_unit(sequence)
    slots = sequence["slots"]
    tokens = [(s["kind"], s["midi"]) for s in slots]
    groups = defaultdict(list)
    visits = 0
    for section in sections:
        start, end = section["start"] / grid_seconds, section["end"] / grid_seconds
        first, stop = round(start), round(end)
        if (abs(start - first) > 1e-8 or abs(end - stop) > 1e-8 or stop <= first):
            continue
        visits += stop - first
        if visits > remaining:
            raise ValueError("Report exceeds 10000 expanded slot visits")
        phrase = tuple(tokens[i % len(tokens)] for i in range(first, stop))
        groups[phrase].append(section)
    # A group compactly denotes all exact match pairs among its members.
    return [{"code": "exact-phrase-repeat", "address": sequence["address"],
             "slotCount": len(phrase), "matchedSections": group,
             "explanation": "Equal ordered nominal note/rest/tie tokens; not a quality judgment."}
            for phrase, group in groups.items() if len(group) > 1], visits


def _source(document, catalog, raw_bytes):
    canonical = _canonical(document)
    if raw_bytes is not None:
        if not isinstance(raw_bytes, bytes):
            raise TypeError("raw_bytes must be bytes")
        if _canonical(_decode_document(raw_bytes.decode("utf-8-sig"))) != canonical:
            raise ValueError("Raw patch bytes do not match the analyzed patch")
    metadata = {"nodes": catalog._nodes, "rules": catalog._rules,
                "contract": catalog._contract, "templates": catalog._templates}
    return {
        "patchId": document["patchId"], "patchSchemaVersion": document["schemaVersion"],
        "hashKind": "rawBytesSHA256" if raw_bytes is not None else "canonicalJsonSHA256",
        "sha256": _digest(raw_bytes if raw_bytes is not None else canonical),
        "catalogFormatVersion": 1,
        "catalogSnapshotSHA256": _digest(_canonical(metadata)),
        "nativeCommit": catalog._release_identity.get("nativeCommit"),
        "nativeBuild": catalog._release_identity.get("nativeBuild"),
    }


def _report(patch, *, window=None, roles=(), sections=(), raw_bytes=None):
    document = patch.to_dict()
    catalog = patch._catalog
    source = _source(document, catalog, raw_bytes)
    bpm = document["beatsPerMinute"]
    common = _window_bounds(window, 0) if window is not None else None
    sections = _sections(sections, common)
    graphs = sorted(walk_graphs(document["rootGraph"]), key=lambda item: item[0]["id"].lower())
    addresses, sequences, advisories = {}, [], []
    budget = MAX_SLOT_VISITS
    for graph, _ in graphs:
        for saved in sorted(graph["nodes"], key=lambda n: n["id"].lower()):
            address = _address(graph, saved)
            addresses[_address_key(address)] = address
            if saved["typeKey"] != "generator.note-sequencer":
                continue
            node = Node(patch, catalog.describe("generator.note-sequencer"), saved=saved)
            scale = 1 if node.get("pattern-timing") else 60 / bpm
            local = tuple(t / scale for t in common) if common is not None else None
            sequence = analyze_note_pattern(node, bpm=bpm, window=local, _max_slot_visits=budget)
            sequence["address"] = address
            sequence["isMuted"] = saved.get("isMuted", False)
            sequence["isBypassed"] = saved.get("isBypassed", False)
            budget -= sequence["slotVisits"]
            repeats, visits = _phrases(sequence, sections, budget)
            budget -= visits
            advisories.extend(repeats)
            if any(e["pitchOffsetClamped"] for e in sequence["events"] or ()):
                advisories.append({"code": "pitch-offset-clamped", "address": address,
                                   "explanation": "Stored pitch exceeds reference-relative native range."})
            sequences.append(sequence)
    roles = _roles(roles, addresses)
    assigned = {_address_key(node): role["id"] for role in roles for node in role["nodes"]}
    for sequence in sequences:
        sequence["roleId"] = assigned.get(_address_key(sequence["address"]))
    section_reports = []
    for section in sections:
        metrics = [_section_metrics(sequence, section) for sequence in sequences]
        lookup = {_address_key(m["address"]): m for m in metrics}
        section_reports.append({**section, "sequences": metrics,
                                "roles": [_role_metrics(role, lookup) for role in roles]})
    routes, routing_advisories = inspect_routes(patch, graphs, roles)
    advisories.extend(routing_advisories)
    statuses = {s["timingStatus"] for s in sequences}
    timing_status = next(iter(statuses)) if len(statuses) == 1 else "partial" if statuses else "unavailable"
    return {
        "reportVersion": 1, "source": source,
        "assumptions": {"bpm": bpm, "origin": "transportZero",
                        "windowSeconds": list(common) if common is not None else None,
                        "windowMode": "common" if common is not None else "perSequenceInitialCycle",
                        "roles": roles, "sections": sections, "meter": None,
                        "scenario": "savedStaticLoopAtConstantTempo"},
        "validation": {"valid": True, "errors": []},
        "coverage": {
            "score": _status("available" if sequences else "unavailable",
                             "Saved Note Sequencer slots only; not all sound sources."),
            "timing": _status(timing_status, "See each sequencer's timingStatus; ideal control times."),
            "route": _status(routes["status"], "Graph-local typed configuration; unresolved composite/state paths are partial."),
            "balance": _status(routes["status"], "Saved Audio coefficients and gain bases only; not measured loudness."),
            "acoustic": _status("unavailable", "No audio samples."),
            "listener": _status("unavailable", "No listening evidence."),
        },
        "sequences": sequences, "routes": routes, "sections": section_reports,
        "advisories": sorted(advisories, key=lambda x: (x["code"], _address_key(x["address"]),
                                                       x.get("connectionId", ""),
                                                       [s["id"] for s in x.get("matchedSections", [])])),
        "slotVisits": MAX_SLOT_VISITS - budget,
    }


def analyze_patch(patch, *, window=None, roles=(), sections=(), raw_bytes=None):
    """Analyze a validated native Patch; common window and sections use seconds.

    Without a common window, each saved loop has its own initial-cycle report.
    Role ownership must be explicit, using graph-qualified native node IDs.
    No source mutation, audio execution, or inferred musical quality.
    """
    if not isinstance(patch, Patch):
        raise TypeError("patch must be a Patch")
    patch.validate().raise_for_errors()
    return _report(patch, window=window, roles=roles, sections=sections, raw_bytes=raw_bytes)


def analyze_patch_file(path, *, catalog, window=None, roles=(), sections=()):
    """Strictly decode and validate once; report the exact input byte hash."""
    raw = Path(path).read_bytes()
    patch = Patch._from_document(_decode_document(raw.decode("utf-8-sig")), catalog,
                                 allow_composites=True)
    return _report(patch, window=window, roles=roles, sections=sections, raw_bytes=raw)
