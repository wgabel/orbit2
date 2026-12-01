"""Typed, graph-local routing and static gain evidence; never a DSP evaluator."""
from collections import defaultdict

from .patch import Node

# Audited native articulation requirements. Pluck also accepts independent
# audio excitation; do not infer requirements for arbitrary other generators.
_ARTICULATION = {
    "generator.physical-pluck": ("trigger-in", "excitation-in"),
    "generator.physical-marimba": ("trigger-in",),
    "generator.physical-electric-guitar": ("trigger-in",),
    "generator.kick-drum": ("trigger-in",),
    "generator.physical-clarinet": ("gate-in",),
    "generator.physical-flute": ("gate-in",),
    "generator.physical-brass": ("gate-in",),
    "generator.physical-violin": ("gate-in",),
}
_SCORE_PORTS = {"pitch-out", "gate-out", "trigger-out", "velocity-out"}


def _address(graph_id, node_id):
    return {"graphId": graph_id, "nodeId": node_id}


def _key(address):
    return address["graphId"].lower(), address["nodeId"].lower()


def _closure(seeds, adjacency):
    """Graph reachability without enumerating exponentially many paths."""
    seen, pending = set(), list(seeds)
    while pending:
        current = pending.pop()
        if current not in seen:
            seen.add(current)
            pending.extend(adjacency.get(current, ()))
    return seen


def _endpoints(graph, owner, patch, definitions):
    """Resolve leaf metadata, and describe boundary ports without assuming activity."""
    nodes, ports, handles, boundaries = {}, {}, {}, set()
    enums = patch._catalog._rules["boundaryEnumValues"]["signalType"]

    def add_boundary(node_id, exposed, direction):
        boundaries.add(node_id.lower())
        for port in exposed:
            ports[(node_id.lower(), port["id"].lower())] = {
                "nodeId": node_id, "portId": port["id"], "portKey": None,
                "signalType": enums[str(port["signalType"])],
                "direction": direction, "active": None,
            }

    for saved in graph["nodes"]:
        node_id = saved["id"]
        key = node_id.lower()
        nodes[key] = saved
        composite = saved.get("composite")
        if composite is not None:
            add_boundary(node_id, composite["inputs"], "Input")
            add_boundary(node_id, composite["outputs"], "Output")
            continue
        handle = Node(patch, definitions[saved["typeKey"]], saved=saved)
        handles[key] = handle
        for port in saved["ports"]:
            meta = handle.describe_port(port["key"])
            ports[(key, port["id"].lower())] = {
                "nodeId": node_id, "portId": port["id"], "portKey": port["key"],
                "signalType": meta["signalType"], "direction": meta["direction"],
                "active": meta["isActive"],
            }

    if owner is not None:
        composite = owner["composite"]
        add_boundary(composite["inputRackId"], composite["inputs"], "Output")
        add_boundary(composite["outputRackId"], composite["outputs"], "Input")
    return nodes, ports, handles, boundaries


def _edge_report(edge, ports, handles):
    def endpoint(end):
        address = edge[end]
        return ports[(address["nodeId"].lower(), address["portId"].lower())]

    source, destination = endpoint("source"), endpoint("destination")
    states = (source["active"], destination["active"])
    active = False if False in states else None if None in states else True
    # The native sequencer emitter multiplies these three outputs by the
    # saved Notes selector. Its port definitions remain active in either mode.
    handle = handles.get(source["nodeId"].lower())
    suppressed = (handle is not None and
                  handle.type_key == "generator.note-sequencer" and
                  source["portKey"] in {"gate-out", "trigger-out", "velocity-out"} and
                  handle.get("pattern-articulation") == 0)
    return {"id": edge["id"], "source": source, "destination": destination,
            "amount": edge["amount"], "active": active,
            "zeroAmount": edge["amount"] == 0,
            "sourceSignalStatus": "suppressed" if suppressed else "notEvaluated",
            "suppressionReason": "sequencerPitchOnly" if suppressed else None}


def _adjacency(edges):
    forward, reverse = defaultdict(list), defaultdict(list)
    for edge in edges:
        source = edge["source"]["nodeId"].lower()
        target = edge["destination"]["nodeId"].lower()
        forward[source].append(target)
        reverse[target].append(source)
    return forward, reverse


def _state_unresolved(node):
    return node.get("isMuted", False) or node.get("isBypassed", False)


def _audio_paths(graph_id, owner, nodes, handles, boundaries, edges, definitions):
    audio = [e for e in edges if e["destination"]["signalType"] == "Audio"]
    active = [e for e in audio if e["active"] is True]
    forward, reverse = _adjacency(active)
    _, nonzero_reverse = _adjacency([e for e in active if not e["zeroAmount"]])
    _, possible_reverse = _adjacency([e for e in audio if e["active"] is not False])
    masters = {key for key, node in nodes.items() if node["typeKey"] == "output.master"}
    reaches = _closure(masters, reverse)
    nonzero = _closure(masters, nonzero_reverse)
    boundary_reachable = _closure(boundaries, possible_reverse)
    paths = []
    for key, handle in sorted(handles.items()):
        if not any(p["direction"] == "Output" and p["signalType"] == "Audio"
                   for p in handle.list_ports(active_only=True)):
            continue
        reachable = _closure([key], forward)
        # Keep the union of edges on known master paths, including parallel
        # branches, instead of implying a unique route or enumerating paths.
        path_edges = [e for e in active if e["source"]["nodeId"].lower() in reachable
                      and e["destination"]["nodeId"].lower() in reaches]
        states = sorted((nodes[k]["id"] for k in reachable & reaches
                         if k in nodes and _state_unresolved(nodes[k])), key=str.lower)
        if _state_unresolved(nodes[key]) and nodes[key]["id"] not in states:
            states.append(nodes[key]["id"])
        unresolved = owner is not None or key in boundary_reachable
        reaches_master = True if key in reaches else None if unresolved else False
        nonzero_path = True if key in nonzero else None if unresolved else False
        paths.append({
            "address": _address(graph_id, handle.id), "typeKey": handle.type_key,
            "category": definitions[handle.type_key]["category"],
            "status": "partial" if unresolved or states else "available",
            "configuredAudioPath": reaches_master,
            "nonzeroAmountPath": nonzero_path,
            "masterPathEdgeIds": [e["id"] for e in path_edges],
            "unresolvedBoundary": unresolved,
            "unresolvedStateNodeIds": states,
        })
    return paths


def _articulation(graph_id, handles, nodes, incoming):
    result = []
    for key, handle in sorted(handles.items()):
        required = _ARTICULATION.get(handle.type_key)
        if required is None:
            continue
        active_inputs = [p for p in required if handle.is_port_active(p)]
        candidates = [e for e in incoming[key] if e["destination"]["portKey"] in active_inputs]
        connected = [e for e in candidates if e["active"] is True and not e["zeroAmount"]]
        eligible = [e for e in connected if e["sourceSignalStatus"] != "suppressed"]
        uncertain = any(e["active"] is None and e["sourceSignalStatus"] != "suppressed"
                        and not e["zeroAmount"] for e in candidates)
        state_uncertain = _state_unresolved(nodes[key]) or any(
            _state_unresolved(nodes.get(e["source"]["nodeId"].lower(), {})) for e in connected)
        result.append({
            "address": _address(graph_id, handle.id), "typeKey": handle.type_key,
            "requiredAnyOf": active_inputs,
            "status": "partial" if uncertain or state_uncertain else "available",
            "configuredArticulation": True if eligible else None if uncertain else False,
            "connectionIds": [e["id"] for e in candidates],
            "activeConnectionIds": [e["id"] for e in connected],
            "eligibleConnectionIds": [e["id"] for e in eligible],
            "suppressedConnectionIds": [e["id"] for e in connected
                                        if e["sourceSignalStatus"] == "suppressed"],
        })
    return result


def _gains(graph_id, handles, nodes, incoming):
    gains = []
    for key, handle in sorted(handles.items()):
        parameters = (["gain"] if handle.type_key == "processor.gain" else [])
        if "output-gain" in handle._definitions:
            parameters.append("output-gain")
        for parameter in parameters:
            meta = handle.describe_parameter(parameter)
            modulation = [e for e in incoming[key]
                          if e["destination"]["portKey"] == meta["modulationPortKey"]]
            gains.append({
                "address": _address(graph_id, handle.id), "parameterKey": parameter,
                "baseValue": meta["baseValue"], "unit": meta["unit"],
                "active": meta["isActive"],
                "modulationConnectionIds": [e["id"] for e in modulation],
                "activeModulationConnectionIds": [e["id"] for e in modulation
                                                   if e["active"] is True and not e["zeroAmount"]],
                "isMuted": nodes[key].get("isMuted", False),
                "isBypassed": nodes[key].get("isBypassed", False),
            })
    return gains


def inspect_routes(patch, graphs, roles):
    """Return graph-qualified configuration evidence and scoped advisories."""
    catalog = patch._catalog
    definitions = {d["persistedTypeKey"]: d for d in catalog._nodes.values()
                   if d["metadataStatus"] == "leaf-definition"}
    graph_reports, advisories = [], []
    for graph, owner in graphs:
        graph_id = graph["id"]
        nodes, ports, handles, boundaries = _endpoints(graph, owner, patch, definitions)
        edges = [_edge_report(e, ports, handles) for e in sorted(graph["connections"],
                                                       key=lambda e: e["id"].lower())]
        incoming = defaultdict(list)
        for edge in edges:
            incoming[edge["destination"]["nodeId"].lower()].append(edge)
        paths = _audio_paths(graph_id, owner, nodes, handles, boundaries, edges, definitions)
        articulations = _articulation(graph_id, handles, nodes, incoming)
        gains = _gains(graph_id, handles, nodes, incoming)
        partial = bool(boundaries) or any(_state_unresolved(n) for n in nodes.values())
        for path in paths:
            if path["category"] == "generator" and path["configuredAudioPath"] is False:
                advisories.append({"code": "no-active-audio-path", "address": path["address"],
                                   "explanation": "No configured active Audio route to root Master Output."})
        for item in articulations:
            if item["configuredArticulation"] is False and item["status"] == "available":
                advisories.append({"code": "missing-required-articulation-route",
                                   "address": item["address"],
                                   "requiredAnyOf": item["requiredAnyOf"],
                                   "explanation": "No active, nonzero, unsuppressed articulation or supported excitation input."})
        for edge in edges:
            if edge["destination"]["signalType"] == "Audio" and edge["zeroAmount"]:
                advisories.append({"code": "zero-static-trim",
                                   "address": _address(graph_id, edge["source"]["nodeId"]),
                                   "connectionId": edge["id"], "amount": 0,
                                   "explanation": "Saved Audio connection coefficient is zero; not a measured level."})
        for key in sorted(boundaries):
            node_id = nodes[key]["id"] if key in nodes else next(
                (p["nodeId"] for (n, _), p in ports.items() if n == key), key)
            advisories.append({"code": "unresolved-composite-boundary",
                               "address": _address(graph_id, node_id),
                               "explanation": "Boundary activity and macro traversal are not modeled."})
        graph_reports.append({
            "graphId": graph_id, "ownerNodeId": owner["id"] if owner else None,
            "status": "partial" if partial else "available",
            "nodes": [{"address": _address(graph_id, n["id"]), "typeKey": n["typeKey"],
                       "isMuted": n.get("isMuted", False), "isBypassed": n.get("isBypassed", False)}
                      for _, n in sorted(nodes.items())],
            "connections": edges, "audioPaths": paths, "articulation": articulations,
            "gainParameters": gains,
            "mixerInputs": [{"address": _address(graph_id, n["id"]),
                             "connectionIds": [e["id"] for e in incoming[k]
                                               if e["destination"]["portKey"] == "audio-in"]}
                            for k, n in sorted(nodes.items()) if n["typeKey"] == "processor.mixer"],
        })

    role_reports = []
    for role in roles:
        assigned = {_key(address) for address in role["nodes"]}
        paths, controls = [], []
        for graph in graph_reports:
            gid = graph["graphId"]
            paths.extend(p["address"] for p in graph["audioPaths"] if _key(p["address"]) in assigned)
            for edge in graph["connections"]:
                src = edge["source"]
                if ((gid.lower(), src["nodeId"].lower()) in assigned and
                        src["portKey"] in _SCORE_PORTS):
                    controls.append({"graphId": gid, "connectionId": edge["id"],
                                     "target": _address(gid, edge["destination"]["nodeId"]),
                                     "active": edge["active"], "zeroAmount": edge["zeroAmount"],
                                     "sourceSignalStatus": edge["sourceSignalStatus"]})
        role_reports.append({"roleId": role["id"], "assignedAudioSources": paths,
                             "directScoreConnections": controls})
    status = "partial" if any(g["status"] == "partial" for g in graph_reports) else "available"
    return {"status": status, "graphs": graph_reports, "roles": role_reports}, advisories
