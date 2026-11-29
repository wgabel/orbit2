"""Native-generated template fixtures for opt-in structural validation."""
from copy import deepcopy
import json
import os
from pathlib import Path
import sys
import unittest
from uuid import uuid4

from orbit2 import Catalog, Patch, PatchValidationError, validate_patch


def load_templates(directory):
    data = json.loads((directory / "composite-templates.json").read_text(encoding="utf-8"))
    if data["compositeTemplatesFormatVersion"] != 1 or data["patchSchemaVersion"] != 1:
        raise ValueError("Unsupported native composite template format")
    return data["templates"]


def wrap(node):
    graph_id = str(uuid4())
    return {"schemaVersion": 1, "patchId": str(uuid4()),
            "rootGraph": {"id": graph_id, "nodes": [deepcopy(node)], "connections": []},
            "beatsPerMinute": 120, "activeGraphId": graph_id, "canvasLayouts": []}


def nested_example(directory):
    drone = deepcopy(load_templates(directory)["preset.drone.layered-fifth"]["node"])
    outer = {"id": str(uuid4()), "typeKey": "composite.graph", "parameters": [], "ports": [],
             "isMuted": False, "isBypassed": False,
             "composite": {"name": "Nested preview", "inputRackId": str(uuid4()),
                           "outputRackId": str(uuid4()), "inputs": [], "outputs": [],
                           "graph": {"id": str(uuid4()), "nodes": [drone], "connections": []},
                           "macros": []}}
    patch = wrap(outer)
    child = patch["rootGraph"]["nodes"][0]["composite"]["graph"]
    inner = child["nodes"][0]["composite"]
    patch["activeGraphId"] = inner["graph"]["id"]
    patch["canvasLayouts"] = [{"graphId": inner["graph"]["id"], "panX": 0, "panY": 0, "zoom": 1,
                                "positions": [{"nodeId": inner["inputRackId"], "x": 0, "y": 0}]}]
    return patch


def inner_composite(document):
    return document["rootGraph"]["nodes"][0]["composite"]["graph"]["nodes"][0]["composite"]


def invalid_endpoint(document):
    document = deepcopy(document)
    edge = inner_composite(document)["graph"]["connections"][0]
    edge["source"]["nodeId"] = document["rootGraph"]["nodes"][0]["id"]
    return document


def instance_example(catalog):
    patch = Patch.create("Independent composite instruments", catalog=catalog)
    master = patch.add_node("output.master")
    root_id = patch.list_graph_ids()[0]
    master_port = next(port["id"] for node in patch.get_graph(root_id)["nodes"]
                       if node["id"] == master.id for port in node["ports"]
                       if port["key"] == "audio-in")
    first, first_id = patch.with_composite("preset.drone.layered-fifth")
    second, second_id = first.with_composite("preset.drone.layered-fifth")
    node = next(n for n in second.get_graph(root_id)["nodes"] if n["id"] == first_id)
    output_id = node["composite"]["outputs"][0]["id"]
    connected, _ = second.with_connection(root_id, first_id, output_id,
                                          master.id, master_port, amount=0.2)
    return patch, first, connected, first_id, second_id


def identities(value):
    """Native identity/reference values, excluding derived boundary keys."""
    from uuid import UUID
    found = set()
    if isinstance(value, dict):
        for item in value.values():
            found.update(identities(item))
    elif isinstance(value, list):
        for item in value:
            found.update(identities(item))
    elif isinstance(value, str):
        try:
            found.add(UUID(value))
        except ValueError:
            pass
    return found


def edited_macro_example(directory, catalog):
    patch = Patch.load(directory / "deferred-macro-input.json", catalog=catalog,
                       allow_composites=True)
    root_id = patch.list_graph_ids()[0]
    wrapper = patch.get_graph(root_id)["nodes"][0]
    wrapper_id = wrapper["id"]
    existing = wrapper["composite"]["macros"][0]
    child_id = wrapper["composite"]["graph"]["id"]
    edited = patch.with_macro_changes(root_id, wrapper_id, existing["id"],
                                     name="  Size revised  ", base_value=0.75)
    expanded, first_id = edited.with_node("generator.oscillator", graph_id=child_id, frequency=110)
    expanded, second_id = expanded.with_node("generator.oscillator", graph_id=child_id, frequency=220)
    bindings = []
    for node in expanded.get_graph(child_id)["nodes"]:
        if node["id"] in (first_id, second_id):
            parameter = next(p for p in node["parameters"] if p["key"] == "frequency")
            bindings.append({"target": {"nodeId": node["id"], "parameterId": parameter["id"]},
                             "atZero": 110, "atOne": 440, "exponent": 2})
    result, macro_id = expanded.with_macro(root_id, wrapper_id, name="Pitch",
                                          bindings=bindings, default_value=0.25)
    return patch, expanded, result, root_id, wrapper_id, macro_id, bindings


class CompositeValidationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.data = Path(os.environ["ORBIT_AGENT_KIT_DATA"])
        cls.catalog = Catalog.load(cls.data)

    def test_native_macro_free_templates_and_nested_graph(self):
        templates = load_templates(self.data)
        self.assertIn("preset.drone.layered-fifth", templates)

        for key, entry in templates.items():
            with self.subTest(key=key):
                document = wrap(entry["node"])
                original = deepcopy(document)
                result = validate_patch(document, self.catalog, allow_composites=True)
                self.assertTrue(result.is_valid, result.errors)
                self.assertEqual(original, document)
                self.assertFalse(validate_patch(document, self.catalog).is_valid)
        document = nested_example(self.data)
        self.assertTrue(validate_patch(document, self.catalog, allow_composites=True).is_valid)

    def test_independent_composite_instances_and_scoped_operations(self):
        templates = load_templates(self.data)
        self.assertEqual(set(templates), set(self.catalog.list_composite_templates()))
        for key, entry in templates.items():
            with self.subTest(key=key):
                a = self.catalog.instantiate_composite(key)
                b = self.catalog.instantiate_composite(key)
                self.assertFalse(identities(a) & identities(b))
                self.assertFalse(identities(a) & identities(entry["node"]))
                self.assertTrue(validate_patch(wrap(a), self.catalog, allow_composites=True).is_valid)

        original, first, connected, first_id, second_id = instance_example(self.catalog)
        root_id = original.list_graph_ids()[0]
        self.assertEqual(1, len(original.get_graph(root_id)["nodes"]))
        self.assertEqual(2, len(first.get_graph(root_id)["nodes"]))
        self.assertEqual([], first.get_graph(root_id)["connections"])
        root = connected.get_graph(root_id)
        self.assertEqual(3, len(root["nodes"]))
        self.assertEqual(1, len(root["connections"]))
        a, b = [next(n for n in root["nodes"] if n["id"] == identity)
                for identity in (first_id, second_id)]
        self.assertFalse(identities(a) & identities(b))
        child = a["composite"]["graph"]
        self.assertIn(child["id"], connected.list_graph_ids())
        snapshot = connected.get_graph(child["id"])
        snapshot["nodes"].clear()
        self.assertEqual(child, connected.get_graph(child["id"]))
        before = connected.to_dict()
        with self.assertRaises(PatchValidationError):
            connected.with_connection(root_id, child["nodes"][0]["id"],
                                      child["nodes"][0]["ports"][0]["id"], first_id,
                                      a["composite"]["inputs"][0]["id"])
        self.assertEqual(before, connected.to_dict())
        with self.assertRaises(KeyError):
            connected.with_composite("preset.drone.layered-fifth", graph_id=str(uuid4()))
        nested, nested_id = connected.with_composite("preset.drone.layered-fifth",
                                                      graph_id=child["id"])
        self.assertIn(nested_id, {n["id"] for n in nested.get_graph(child["id"])["nodes"]})
        self.assertEqual(before, connected.to_dict())
        self.assertTrue(nested.validate().is_valid)
        expanded, leaf_id = nested.with_node("generator.oscillator", graph_id=child["id"],
                                             frequency=220)
        leaf = next(n for n in expanded.get_graph(child["id"])["nodes"] if n["id"] == leaf_id)
        self.assertEqual(220, next(p["baseValue"] for p in leaf["parameters"] if p["key"] == "frequency"))
        self.assertNotIn(leaf_id, {n["id"] for n in nested.get_graph(child["id"])["nodes"]})
        self.assertTrue(expanded.validate().is_valid)

    def test_macro_reference_remapping_and_scoped_leaf_edit(self):
        from orbit2.composites import clone_template
        original = json.loads((self.data / "deferred-macro-input.json").read_text())
        node = original["rootGraph"]["nodes"][0]
        clone = clone_template(node)
        self.assertFalse(identities(node) & identities(clone))
        self.assertTrue(validate_patch(wrap(clone), self.catalog, allow_composites=True).is_valid)
        composite = clone["composite"]
        self.assertEqual(composite["inputs"][0]["id"], composite["macros"][0]["modulationInputId"])
        graph = composite["graph"]
        oscillator = graph["nodes"][0]
        target = composite["macros"][0]["bindings"][0]["target"]
        self.assertEqual(oscillator["id"], target["nodeId"])
        self.assertIn(target["parameterId"], {p["id"] for p in oscillator["parameters"]})
        patch = Patch.load(self.data / "deferred-macro-input.json", catalog=self.catalog,
                           allow_composites=True)
        child = node["composite"]["graph"]
        before = patch.to_dict()
        edited = patch.with_parameters(child["id"], child["nodes"][0]["id"], {"frequency": 330})
        saved = edited.get_graph(child["id"])["nodes"][0]
        self.assertEqual(330, next(p["baseValue"] for p in saved["parameters"] if p["key"] == "frequency"))
        self.assertEqual(node["composite"]["macros"],
                         edited.to_dict()["rootGraph"]["nodes"][0]["composite"]["macros"])
        self.assertEqual(before, patch.to_dict())
        with self.assertRaises(ValueError):
            patch.with_parameters(child["id"], child["nodes"][0]["id"], {"frequency": -1})
        self.assertEqual(before, patch.to_dict())

    def test_static_macro_authoring_edit_and_atomic_rejection(self):
        original, expanded, patch, root_id, wrapper_id, macro_id, bindings = edited_macro_example(
            self.data, self.catalog)
        old_macro = original.list_macros(root_id, wrapper_id)[0]
        revised, created = patch.list_macros(root_id, wrapper_id)
        self.assertEqual(old_macro["id"], revised["id"])
        self.assertEqual(old_macro["modulationInputId"], revised["modulationInputId"])
        self.assertEqual(old_macro["bindings"], revised["bindings"])
        self.assertEqual("Size revised", revised["name"])
        self.assertEqual(0.75, revised["baseValue"])
        self.assertEqual(macro_id, created["id"])
        self.assertEqual(0.25, created["defaultValue"])
        self.assertEqual(0.25, created["baseValue"])
        self.assertNotIn("modulationInputId", created)
        self.assertEqual(bindings, created["bindings"])
        self.assertEqual(1, len(expanded.list_macros(root_id, wrapper_id)))
        self.assertEqual("Size", old_macro["name"])
        before = patch.to_dict()
        reversed_bindings = deepcopy(bindings)
        reversed_bindings[0].update(atZero=440, atOne=110, exponent=1)
        updated = patch.with_macro_changes(root_id, wrapper_id, macro_id,
                                           bindings=reversed_bindings, default_value=0.5,
                                           base_value=0.9)
        self.assertEqual(reversed_bindings, updated.list_macros(root_id, wrapper_id)[1]["bindings"])
        self.assertEqual(0.9, updated.list_macros(root_id, wrapper_id)[1]["baseValue"])
        self.assertEqual(before["rootGraph"]["nodes"][0]["composite"]["graph"],
                         updated.to_dict()["rootGraph"]["nodes"][0]["composite"]["graph"])
        for changes in ({"base_value": 2}, {"name": "SIZE REVISED"},
                        {"bindings": revised["bindings"]}, {"bindings": []}):
            with self.subTest(changes=changes), self.assertRaises(PatchValidationError):
                patch.with_macro_changes(root_id, wrapper_id, macro_id, **changes)
        with self.assertRaises(ValueError):
            patch.with_macro_changes(root_id, wrapper_id, macro_id,
                                     modulation_input_id=old_macro["modulationInputId"])
        with self.assertRaises(PatchValidationError):
            patch.with_macro(root_id, wrapper_id, name="Duplicate", bindings=bindings)
        created["bindings"].clear()
        bindings.clear()
        self.assertEqual(before, patch.to_dict())
        self.assertTrue(updated.validate().is_valid)

    def test_graph_scope_mirrors_racks_and_layout_rejections(self):
        original = nested_example(self.data)
        broken = invalid_endpoint(original)
        self.assertIn("endpoint", {d.code for d in validate_patch(broken, self.catalog, allow_composites=True).errors})
        changes = [
            ("identity", lambda d: inner_composite(d)["graph"].update(id=d["rootGraph"]["id"])),
            ("identity", lambda d: inner_composite(d).update(outputRackId=inner_composite(d)["inputRackId"])),
            ("boundary", lambda d: inner_composite(d)["inputs"][0].update(signalType=999)),
            ("boundary-mirror", lambda d: d["rootGraph"]["nodes"][0]["composite"]["graph"]["nodes"][0]["ports"].clear()),
            ("layout-node", lambda d: d["canvasLayouts"][0]["positions"][0].update(nodeId=d["rootGraph"]["nodes"][0]["id"])),
        ]
        for code, change in changes:
            with self.subTest(code=code):
                document = deepcopy(original)
                change(document)
                before = deepcopy(document)
                errors = validate_patch(document, self.catalog, allow_composites=True).errors
                self.assertIn(code, {d.code for d in errors}, errors)
                self.assertEqual(before, document)

    def test_native_macro_fixtures_and_invalid_mappings(self):
        for name in ("deferred-static-macro.json", "deferred-macro-input.json"):
            document = json.loads((self.data / name).read_text(encoding="utf-8"))
            before = deepcopy(document)
            result = validate_patch(document, self.catalog, allow_composites=True)
            self.assertTrue(result.is_valid, result.errors)
            self.assertEqual(before, document)
            self.assertFalse(validate_patch(document, self.catalog).is_valid)

        original = json.loads((self.data / "deferred-macro-input.json").read_text(encoding="utf-8"))
        def composite(d):
            return d["rootGraph"]["nodes"][0]["composite"]

        def macro(d):
            return composite(d)["macros"][0]

        def binding(d):
            return macro(d)["bindings"][0]

        def add_duplicate(d):
            duplicate = deepcopy(macro(d))
            duplicate["id"] = str(uuid4())
            duplicate["name"] = "Second"
            composite(d)["macros"].append(duplicate)

        cases = [
            ("macro-value", lambda d: macro(d).update(baseValue=1.1)),
            ("macro-value", lambda d: macro(d).update(defaultValue=True)),
            ("macro", lambda d: macro(d).update(name=" ")),
            ("macro-binding", lambda d: macro(d).update(bindings=[])),
            ("macro-binding", lambda d: binding(d).update(exponent=0.1)),
            ("macro-binding", lambda d: binding(d).update(atOne=1e20)),
            ("macro-target", lambda d: binding(d)["target"].update(nodeId=str(uuid4()))),
            ("macro-target", lambda d: binding(d)["target"].update(parameterId=str(uuid4()))),
            ("macro-input", lambda d: macro(d).update(modulationInputId=composite(d)["outputs"][0]["id"])),
            ("macro-target", add_duplicate),
            ("macro-input", add_duplicate),
            ("macro", lambda d: composite(d)["macros"].append(deepcopy(macro(d)))),
        ]
        for code, change in cases:
            with self.subTest(code=code, change=change):
                document = deepcopy(original)
                change(document)
                before = deepcopy(document)
                errors = validate_patch(document, self.catalog, allow_composites=True).errors
                self.assertIn(code, {d.code for d in errors}, errors)
                self.assertEqual(before, document)


if __name__ == "__main__":
    if len(sys.argv) == 3 and sys.argv[1] == "--fixtures":
        directory = Path(sys.argv[2])
        catalog = Catalog.load(directory)
        _, _, instances, _, _ = instance_example(catalog)
        instances.save(directory / "composite-instances.json")
        _, _, macro_patch, _, _, _, _ = edited_macro_example(directory, catalog)
        macro_patch.save(directory / "macro-edited.json")
        reloaded = Patch.load(directory / "macro-edited.json", catalog=catalog,
                              allow_composites=True)
        if reloaded.to_dict() != macro_patch.to_dict():
            raise ValueError("Static macro edits failed lossless round trip")
        good = nested_example(directory)
        bad = invalid_endpoint(good)
        validate_patch(good, catalog, allow_composites=True).raise_for_errors()
        if validate_patch(bad, catalog, allow_composites=True).is_valid:
            raise ValueError("Offline validation accepted cross-scope endpoint")
        macro_good = json.loads((directory / "deferred-macro-input.json").read_text(encoding="utf-8"))
        macro_bad = deepcopy(macro_good)
        macro_bad["rootGraph"]["nodes"][0]["composite"]["macros"][0]["baseValue"] = 1.1
        validate_patch(macro_good, catalog, allow_composites=True).raise_for_errors()
        if validate_patch(macro_bad, catalog, allow_composites=True).is_valid:
            raise ValueError("Offline validation accepted out-of-range macro")
        for name, document in (("composite-preview-valid.json", good), ("composite-preview-invalid.json", bad),
                               ("macro-preview-valid.json", macro_good), ("macro-preview-invalid.json", macro_bad)):
            target = directory / name
            target.write_text(json.dumps(document, allow_nan=False), encoding="utf-8")
            if name in ("composite-preview-valid.json", "macro-preview-valid.json"):
                loaded = Patch.load(target, catalog=catalog, allow_composites=True)
                loaded.save(target)
                if json.loads(target.read_text(encoding="utf-8")) != document:
                    raise ValueError(f"Composite round trip lost data: {name}")
    else:
        unittest.main()
