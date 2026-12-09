"""Unit tests for intake_scanner."""

from pathlib import Path
import sys
import tempfile
import unittest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from cataloging_workbench.intake_scanner import scan_intake


class IntakeScannerTest(unittest.TestCase):
    def test_filters_installers_locks_and_caches(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            intake = root / "00-Intake"
            intake.mkdir()

            skipped_paths = [
                "setup.exe",
                "toolchain_installer.msi",
                "vendor_sdk_v2.zip",
                "arm-compiler-13.tar.gz",
                "~$report.docx",
                ".~lock.sheet.xlsx#",
                "notes.swp",
                "download.crdownload",
                "Thumbs.db",
                ".DS_Store",
                "module.pyc",
                "__pycache__/cached.py",
                ".venv/pyvenv.cfg",
                ".git/HEAD",
            ]
            accepted_paths = [
                "datasheet.pdf",
                "sub/bom_rev2.csv",
                "project-schematics.zip",
                "scope_capture.png",
            ]
            for rel in [*skipped_paths, *accepted_paths]:
                target = intake / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_text("fixture", encoding="utf-8")

            report = scan_intake(root)
            self.assertEqual([i.rel_path for i in report.accepted], sorted(accepted_paths))
            skipped_rels = {s.rel_path for s in report.skipped}
            for expected in ["setup.exe", "vendor_sdk_v2.zip", "arm-compiler-13.tar.gz", "~$report.docx", "Thumbs.db", "__pycache__", ".venv", ".git"]:
                self.assertIn(expected, skipped_rels)


if __name__ == "__main__":
    unittest.main()
