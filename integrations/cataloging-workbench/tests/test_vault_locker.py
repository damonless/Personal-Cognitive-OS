"""Dynamic-fixture unit tests for vault_locker."""

from pathlib import Path
import sys
import tempfile
import unittest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from cataloging_workbench.models import ASSET_ZONES
from cataloging_workbench.vault_locker import AssetCollisionError, link_palace_doc_id, lock_asset


def _init_temp_vault(root: Path) -> Path:
    for z in ASSET_ZONES:
        (root / z).mkdir(parents=True, exist_ok=True)
    manifest = root / "manifest.yaml"
    manifest.write_bytes(
        b"schema_version: 1\nvault_id: test-assets\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries: []\n"
    )
    return manifest


class VaultLockerTest(unittest.TestCase):
    def test_dry_run_real_lock_collision_and_link(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            vault = Path(tmp) / "assets"
            manifest = _init_temp_vault(vault)
            src = vault / "00-Intake" / "测试 规格书 [v1.2].txt"
            src.write_bytes(b"datasheet utf8 payload\n")

            dry = lock_asset(src, vault, zone="20-Datasheets", dry_run=True)
            self.assertTrue(dry.dry_run)
            self.assertTrue(src.exists())
            self.assertIn("entries: []", manifest.read_text(encoding="utf-8"))

            locked = lock_asset(src, vault, zone="20-Datasheets", dry_run=False)
            self.assertFalse(locked.dry_run)
            self.assertFalse(src.exists())
            dest = vault / "20-Datasheets" / "测试 规格书 [v1.2].txt"
            self.assertTrue(dest.is_file())
            self.assertEqual(locked.bytes, len(b"datasheet utf8 payload\n"))
            raw_manifest = manifest.read_bytes()
            self.assertNotIn(b"\r\n", raw_manifest)
            self.assertIn('rel_path: "20-Datasheets/测试 规格书 [v1.2].txt"', raw_manifest.decode("utf-8"))

            dup = vault / "00-Intake" / "测试 规格书 [v1.2].txt"
            dup.write_bytes(b"other")
            with self.assertRaises(AssetCollisionError):
                lock_asset(dup, vault, zone="20-Datasheets", dry_run=False)

            self.assertTrue(link_palace_doc_id(manifest, locked.asset_id, "ring0:doc-20261209-12345678"))
            self.assertTrue(link_palace_doc_id(manifest, locked.asset_id, "ring0:doc-20261209-12345678"))
            text = manifest.read_text(encoding="utf-8")
            self.assertEqual(text.count("ring0:doc-20261209-12345678"), 1)


if __name__ == "__main__":
    unittest.main()
