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

    def test_mount_block_isolation_key_order_and_fail_closed_paths(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets = root / "assets"
            palace = root / "palace"
            palace.mkdir()
            (assets / "00-Personal" / "10-Documents").mkdir(parents=True, exist_ok=True)
            (assets / "20-Packs" / "pack-a" / "10-Documents").mkdir(parents=True, exist_ok=True)
            (assets / "20-Packs" / "pack-b" / "10-Documents").mkdir(parents=True, exist_ok=True)
            (assets / "20-Packs" / "custom-a" / "10-Documents").mkdir(parents=True, exist_ok=True)
            (assets / "manifest.yaml").write_bytes(b"schema_version: 1\nentries: []\n")

            src = root / "note.txt"
            src.write_text("hello", encoding="utf-8")

            # 1. pack-a omits rel_path; must NOT bleed into pack-b's rel_path
            (palace / "palace.yaml").write_text(
                "mounts:\n  - id: pack-a\n    mode: ro\n  - id: pack-b\n    rel_path: 20-Packs/pack-b\n",
                encoding="utf-8",
            )
            rec_a = lock_asset(src, assets, mount_id="pack-a", palace_root=palace, dry_run=True)
            self.assertEqual(rec_a.rel_path, "20-Packs/pack-a/10-Documents/note.txt")

            # 2. Arbitrary key order (rel_path before id) within single - item resolves cleanly
            (palace / "palace.yaml").write_text(
                "mounts:\n  - rel_path: 20-Packs/custom-a\n    id: pack-a\n",
                encoding="utf-8",
            )
            rec_reordered = lock_asset(src, assets, mount_id="pack-a", palace_root=palace, dry_run=True)
            self.assertEqual(rec_reordered.rel_path, "20-Packs/custom-a/10-Documents/note.txt")

            # 3. Inline YAML {/[, .. traversal, leading /, and drive-abs C: fail closed to safe fallback
            for bad_yaml in [
                "mounts: [{id: pack-a, rel_path: 20-Packs/custom-a}]\n",
                "mounts:\n  - {id: pack-a, rel_path: 20-Packs/custom-a}\n",
                "mounts:\n  - id: pack-a\n    rel_path: ../escape\n",
                "mounts:\n  - id: pack-a\n    rel_path: /abs/escape\n",
                "mounts:\n  - id: pack-a\n    rel_path: C:/forbidden\n",
                "mounts:\n  - id: pack-a\n    rel_path: 20-Packs/custom-a\n    asset_root_id: ../bad\n",
                "mounts:\n  - id: pack-a\n    extra:\n      rel_path: 20-Packs/custom-a\n",
                "mounts:\n  - id: pack-a\n    exclude_paths:\n      - id: pack-a\n        rel_path: 20-Packs/custom-a\n",
                "mounts:\n  -\n    id: pack-a\n    rel_path: 20-Packs/custom-a\n",
            ]:
                (palace / "palace.yaml").write_text(bad_yaml, encoding="utf-8")
                rec_safe = lock_asset(src, assets, mount_id="pack-a", palace_root=palace, dry_run=True)
                self.assertEqual(rec_safe.rel_path, "20-Packs/pack-a/10-Documents/note.txt", msg=bad_yaml)


if __name__ == "__main__":
    unittest.main()
