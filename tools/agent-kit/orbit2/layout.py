"""Explicit deterministic placement of one saved graph; no musical edits."""
from collections import defaultdict
from graphlib import TopologicalSorter


def place_graph(graph, owner):
    # The validator has already checked endpoint ownership and acyclicity.
    # Include the implicit racks in the child canvas's position list.
    ids = [node["id"] for node in graph["nodes"]]
    if owner is not None:
        composite = owner["composite"]
        ids = [composite["inputRackId"], *ids, composite["outputRackId"]]
    spelling = {identity.lower(): identity for identity in ids}
    parents = {key: set() for key in spelling}
    for edge in graph["connections"]:
        parents[edge["destination"]["nodeId"].lower()].add(edge["source"]["nodeId"].lower())
    order = TopologicalSorter(parents)
    depth = {}
    for key in order.static_order():
        depth[key] = max((depth[parent] + 1 for parent in parents[key]), default=0)

    rows = defaultdict(int)
    positions = []
    for key, identity in spelling.items():
        column = depth[key]
        row = rows[column]
        rows[column] += 1
        positions.append({"nodeId": identity, "x": column * 420, "y": row * 360})
    return positions
