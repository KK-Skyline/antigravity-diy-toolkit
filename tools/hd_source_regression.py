import errno
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "design" / "hub-redesign"))
import hd_source
import extract_scene_pkg


class ScenePreviewTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / "project.json").write_text(json.dumps({"type": "scene"}), encoding="utf-8")
        self.pkg = self.root / "scene.pkg"
        self.out = self.root / "still.jpg"

    def pack(self, name, data):
        self.pkg.write_bytes(struct.pack("<I", 8) + b"PKGV0024" + struct.pack("<II", 1, len(name))
                             + name + struct.pack("<II", 0, len(data)) + data)

    def render(self):
        return hd_source.run(str(self.root), str(self.out))

    def test_fallback_texture_can_retry_after_io_error(self):
        raw = b"".join(bytes([x * 17, 0, 0, 255]) for _ in range(9) for x in range(16))
        tex = (b"TEXV0005\0TEXI0001\0" + struct.pack("<7I", 0, 0, 16, 9, 16, 9, 0)
               + b"TEXB0004\0" + struct.pack("<4i", 1, -1, 0, 1)
               + struct.pack("<5i", 16, 9, 0, len(raw), len(raw)) + raw)
        self.pack(b"materials/only.tex", tex)
        with patch.object(extract_scene_pkg, "read_entry", side_effect=OSError(errno.EIO, "read")):
            self.assertEqual(self.render(), {"ok": False, "source": "error:OSError"})
        self.assertEqual(self.render()["source"], "largest-opaque-texture")
        self.assertTrue(self.out.read_bytes().startswith(b"\xff\xd8\xff"))

    def test_scene_metadata_read_errors_are_not_cached_as_missing(self):
        self.pack(b"scene.json", b"{}")
        for attempt in (1, 2):
            with self.subTest(attempt=attempt), patch.object(
                extract_scene_pkg, "read_entry", side_effect=[b"{}"] * (attempt - 1) + [OSError(errno.EIO, "read")]
            ):
                self.assertEqual(self.render(), {"ok": False, "source": "error:OSError"})
        self.assertEqual(self.render(), {"ok": False, "source": "no-source"})


if __name__ == "__main__":
    unittest.main()
