"""Clone native composite templates and access saved graph scopes."""
from copy import deepcopy
from uuid import UUID, uuid4


def _known(obj, fields):
    if not isinstance(obj, dict) or obj.keys() - set(fields.split()):
        raise ValueError("Unsupported composite template fields")


def clone_template(template):
    """Remap every identity and reference in a known native template.

    Boundary mirrors share an ID with the exposed port. Reject unknown fields
    rather than risk carrying an unremapped reference into a new instance.
    """
    if template.get("composite") is None:
        raise ValueError("Expected a composite template")
    clone = deepcopy(template)
    ids = {}

    def remap(obj, field):
        identity = UUID(obj[field])
        if not identity.int:
            raise ValueError("Empty template identity")
        if identity not in ids:
            ids[identity] = str(uuid4())
        obj[field] = ids[identity]

    def visit_graph(graph):
        _known(graph, "id nodes connections")
        remap(graph, "id")
        for node in graph["nodes"]:
            visit_node(node)
        for edge in graph["connections"]:
            _known(edge, "id source destination amount")
            remap(edge, "id")
            for end in ("source", "destination"):
                address = edge[end]
                _known(address, "nodeId portId")
                remap(address, "nodeId")
                remap(address, "portId")

    def visit_node(node):
        _known(node, "id typeKey parameters ports composite isMuted isBypassed")
        remap(node, "id")
        composite = node.get("composite")
        for parameter in node["parameters"]:
            _known(parameter, "key id baseValue")
            remap(parameter, "id")
        for port in node["ports"]:
            _known(port, "key id")
            remap(port, "id")
            if composite is not None:
                port["key"] = "boundary-" + UUID(port["id"]).hex
        if composite is None:
            return
        _known(composite, "name inputRackId outputRackId inputs outputs graph macros")
        remap(composite, "inputRackId")
        remap(composite, "outputRackId")
        for side in ("inputs", "outputs"):
            for port in composite[side]:
                _known(port, "id name signalType channelCount fanIn")
                remap(port, "id")
        visit_graph(composite["graph"])
        for macro in composite.get("macros", []):
            _known(macro, "id name defaultValue baseValue bindings modulationInputId")
            remap(macro, "id")
            if macro.get("modulationInputId") is not None:
                remap(macro, "modulationInputId")
            for binding in macro["bindings"]:
                _known(binding, "target atZero atOne exponent")
                target = binding["target"]
                _known(target, "nodeId parameterId")
                remap(target, "nodeId")
                remap(target, "parameterId")

    visit_node(clone)
    return clone


def walk_graphs(graph):
    """Yield the saved graph and its owning composite (None for the root)."""
    yield graph, None
    for node in graph["nodes"]:
        composite = node.get("composite")
        if composite is not None:
            for child, owner in walk_graphs(composite["graph"]):
                yield child, node if owner is None else owner


def find_graph(document, graph_id):
    if isinstance(graph_id, str):
        for graph, owner in walk_graphs(document["rootGraph"]):
            if graph["id"].lower() == graph_id.lower():
                return graph, owner
    raise KeyError(graph_id)
