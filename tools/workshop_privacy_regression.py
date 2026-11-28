import io
import json
import os
import subprocess
import sys
import tempfile
import types
import unittest
from contextlib import redirect_stdout
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
with patch.dict(sys.modules, {"PIL": types.SimpleNamespace(Image=types.SimpleNamespace())}):
    import prepare_hd_wallpaper as wallpaper


class WorkshopPrivacyTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.workshop = self.root / "workshop"
        self.item = self.workshop / "123"
        self.item.mkdir(parents=True)

    def test_portable_metadata_names_are_rejected_before_filesystem_access(self):
        names = [None, [], "", "/rooted.mp4", "C:rooted.mp4", "C:/rooted.mp4",
                 r"\\example.invalid\fictional\movie.mp4", r"\\?\C:\fixture.mp4",
                 "../cover.mp4", r"child\..\cover.mp4", "child/file.mp4:stream",
                 "child/NUL.mp4", "child/trailing. /leaf.mp4", "child/control\x00.mp4"]
        with patch.object(os, "lstat") as probe:
            for value in names:
                with self.subTest(value=value):
                    self.assertIsNone(wallpaper.wallpaper_file(str(self.item), value))
            probe.assert_not_called()

    def test_linked_ancestors_and_output_files_stay_outside_processing(self):
        sibling = self.root / "ordinary-sibling"
        sibling.mkdir()
        (sibling / "movie.mp4").write_text("ordinary sibling", encoding="utf-8")
        link = self.item / "linked"
        if os.name == "nt":
            command = ["cmd.exe", "/d", "/v:off", "/c", "mklink", "/j", str(link), str(sibling)]
            subprocess.run(command, check=True, capture_output=True)
        else:
            link.symlink_to(sibling, target_is_directory=True)

        real_lstat = os.lstat

        def check(path, *args, **kwargs):
            target = Path(path)
            self.assertNotIn(link, target.parents)
            self.assertNotIn(sibling, (target, *target.parents))
            return real_lstat(path, *args, **kwargs)

        with patch.object(os, "lstat", check):
            self.assertIsNone(wallpaper.wallpaper_file(str(self.item), "linked/movie.mp4"))
        poster = self.item / "preview_hd.jpg"
        poster.mkdir()
        self.assertIsNone(wallpaper.wallpaper_destination(str(self.item), poster.name))

    def test_prepare_picks_nested_video_or_regular_fallback_and_hides_local_path(self):
        (self.item / "nested").mkdir()
        (self.item / "nested" / "movie.MP4").write_text("ordinary synthetic movie", encoding="utf-8")
        (self.item / "fallback.webm").write_text("ordinary synthetic fallback", encoding="utf-8")
        manifest = self.item / "project.json"
        manifest.write_text(json.dumps({"file": "nested/movie.MP4"}), encoding="utf-8")
        with patch.object(wallpaper, "STEAM_WORKSHOP_ROOT", str(self.workshop)), \
                patch.object(wallpaper, "write_video_poster", return_value=True) as write, \
                redirect_stdout(io.StringIO()) as output:
            self.assertTrue(wallpaper.prepare_hd_wallpaper("123"))
            self.assertEqual(Path(write.call_args.args[0]), self.item / "nested" / "movie.MP4")
            self.assertNotIn(str(self.item), output.getvalue())
            write.reset_mock()
            (self.item / "nested" / "directory.mp4").mkdir()
            manifest.write_text(json.dumps({"file": "nested/directory.mp4"}), encoding="utf-8")
            self.assertTrue(wallpaper.prepare_hd_wallpaper(str(self.item)))
            self.assertEqual(Path(write.call_args.args[0]), self.item / "fallback.webm")
            (self.item / "preview_hd.jpg").mkdir()
            write.reset_mock()
            self.assertTrue(wallpaper.prepare_hd_wallpaper("123"))
            write.assert_not_called()


if __name__ == "__main__":
    unittest.main()