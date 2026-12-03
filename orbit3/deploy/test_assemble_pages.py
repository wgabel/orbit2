"""Safety checks for the publication boundary; no production site access."""
from pathlib import Path
import tempfile
import unittest

from assemble_pages import assemble, inventory


class AssemblyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        root = Path(self.temp.name)
        self.old = root / "orbit2"
        self.beta = root / "beta"
        self.output = root / "combined"
        self.old.mkdir()
        (self.old / "index.html").write_text('<base href="/orbit2/" />')
        (self.old / "build-manifest.json").write_text("{}")
        (self.old / "_framework").mkdir()
        (self.old / "_framework" / "test.wasm").write_bytes(b"\x00asm")
        self.beta.mkdir()
        (self.beta / "index.html").write_text('<script src="./assets/test.js"></script>')
        (self.beta / "assets").mkdir()
        (self.beta / "assets" / "test.js").write_text("export {};")

    def test_exact_bytes_and_no_changes_to_inputs(self):
        before = inventory(self.old)
        beta = inventory(self.beta)
        assemble(self.old, self.beta, self.output)
        self.assertEqual(inventory(self.old), before)
        self.assertEqual(inventory(self.beta), beta)
        self.assertEqual(
            inventory(self.output),
            before | {f"orbit3/{key}": value for key, value in beta.items()},
        )

    def test_collision_and_existing_output_fail_closed(self):
        (self.old / "orbit3").mkdir()
        with self.assertRaises(ValueError):
            assemble(self.old, self.beta, self.output)
        self.assertFalse(self.output.exists())
        (self.old / "orbit3").rmdir()
        self.output.mkdir()
        with self.assertRaises(ValueError):
            assemble(self.old, self.beta, self.output)

    def test_reject_incomplete_or_linked_source(self):
        (self.old / "build-manifest.json").unlink()
        with self.assertRaises(ValueError):
            assemble(self.old, self.beta, self.output)
        (self.old / "build-manifest.json").write_text("{}")
        (self.beta / "link").symlink_to(self.old / "index.html")
        with self.assertRaises(ValueError):
            assemble(self.old, self.beta, self.output)
        self.assertFalse(self.output.exists())


if __name__ == "__main__":
    unittest.main()
