"""Dynamic-fixture unit tests for card_builder, ingest_bridge, and CLI pipeline."""

import json
from pathlib import Path
import sys
import tempfile
import unittest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from cataloging_workbench.card_builder import build_clean_summary, build_draft_card, build_local_asset_uri, derive_doc_id
from cataloging_workbench.cli import catalog_single_file, main as cli_main
from cataloging_workbench.models import ASSET_ZONES, ExtractionResult, LockedAssetRecord


class PipelineIngestTest(unittest.TestCase):
    def test_uri_encoding_doc_id_and_draft_card_contract(self) -> None:
        uri = build_local_asset_uri("20-Datasheets/测试 规格书 [v1.2].pdf")
        self.assertEqual(uri, "local://${ASSETS_ROOT}/20-Datasheets/%E6%B5%8B%E8%AF%95%20%E8%A7%84%E6%A0%BC%E4%B9%A6%20%5Bv1.2%5D.pdf")
        self.assertNotIn(" ", uri)

        self.assertEqual(derive_doc_id("My_Spec-v1", "body"), "my_spec-v1")
        self.assertEqual(derive_doc_id("My Spec-v1", "body"), "my-spec-v1")
        zh_id = derive_doc_id("中文文档", "body", updated="2026-12-09")
        self.assertRegex(zh_id, r"^doc-20261209-[0-9a-f]{8}$")
        self.assertLessEqual(len(build_clean_summary("# Heading\n\n" + ("word " * 40), "Title")), 120)

        ext = ExtractionResult(
            source_path=Path("scope.png"), title="Scope Capture", markdown="_See image._",
            extraction_tier="L2_REQUIRED", confidence=0.2, needs_l2_multimodal=True,
            l2_reason="Needs visual read_file", suggested_zone="50-Lab-Waveforms",
        )
        rec = LockedAssetRecord(
            asset_id="ast-1234", zone="50-Lab-Waveforms", rel_path="50-Lab-Waveforms/scope.png",
            sha256="a" * 64, bytes=128, ingested_at="2026-12-09T00:00:00Z", source_origin="cataloging-workbench",
        )
        card = build_draft_card(ext, rec, updated="2026-12-09")
        self.assertIn("L2 Multimodal Handoff Required", card.markdown)
        self.assertIn("needs_l2_multimodal: true", card.markdown)
        self.assertIn('visibility: "personal"', card.markdown)

    def test_cli_catalog_dry_run_pending_and_auto_with_mock_pcos(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets = root / "assets"
            palace = root / "palace"
            palace.mkdir()
            for z in ASSET_ZONES:
                (assets / z).mkdir(parents=True, exist_ok=True)
            manifest = assets / "manifest.yaml"
            manifest.write_bytes(b"schema_version: 1\nvault_id: test\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries: []\n")

            mock_cli = root / "mock_pcos.py"
            mock_cli.write_text(
                "import json, sys\n"
                "auto = '--auto' in sys.argv\n"
                "status = 'applied' if auto else 'pending_confirmation'\n"
                "print(json.dumps({'ok': True, 'code': 'OK', 'data': {'status': status, 'doc_key': 'ring0:sample-note', 'catalog_card': {'target_rel_path': '10-Notes/sample-note.md', 'type_and_tags': 'reference | cataloged', 'summary': 'Sample summary', 'links_and_dedup': 'no_duplicates | op=create'}}}))\n",
                encoding="utf-8",
            )
            pcos_shim = root / ("mock_pcos.cmd" if sys.platform == "win32" else "mock_pcos.sh")
            if sys.platform == "win32":
                pcos_shim.write_text(f'@echo off\r\n"{sys.executable}" "{mock_cli}" %*\r\n', encoding="utf-8")
            else:
                pcos_shim.write_text(f'#!/bin/sh\n"{sys.executable}" "{mock_cli}" "$@"\n', encoding="utf-8")
                pcos_shim.chmod(0o755)

            f1 = assets / "00-Intake" / "sample-note.md"
            f1.write_text("# Sample Note\n\nDetailed engineering observation line for testing.\n", encoding="utf-8")
            self.assertEqual(cli_main(["catalog", str(f1), "--assets", str(assets), "--palace", str(palace), "--dry-run", "--json"]), 0)
            self.assertTrue(f1.exists())

            self.assertEqual(cli_main(["catalog", str(f1), "--assets", str(assets), "--palace", str(palace), "--pcos-cmd", str(pcos_shim), "--auto"]), 0)
            self.assertFalse(f1.exists())
            self.assertTrue((assets / "10-Documents" / "sample-note.md").is_file())
            self.assertIn("ring0:sample-note", manifest.read_text(encoding="utf-8"))

    def test_catalog_single_file_forwards_mount_id_to_pcos_ingest(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets, palace = root / "assets", root / "palace"
            (assets / "20-Packs" / "my-pack" / "10-Documents").mkdir(parents=True, exist_ok=True)
            (assets / "manifest.yaml").write_bytes(
                b"schema_version: 1\nvault_id: test\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries: []\n"
            )
            palace.mkdir()
            (palace / "palace.yaml").write_text("mounts:\n  - id: my-pack\n    rel_path: 20-Packs/my-pack\n", encoding="utf-8")

            argv_log = root / "argv.json"
            mock_cli = root / "mock_pcos_mount.py"
            mock_cli.write_text(
                f"import json, pathlib, sys\n"
                f"pathlib.Path({str(argv_log)!r}).write_text(json.dumps(sys.argv[1:]), encoding='utf-8')\n"
                "print(json.dumps({'ok': True, 'code': 'OK', 'data': {'status': 'pending_confirmation', 'doc_key': 'my-pack:note'}}))\n",
                encoding="utf-8",
            )
            shim = root / ("mock_mount.cmd" if sys.platform == "win32" else "mock_mount.sh")
            if sys.platform == "win32":
                shim.write_text(f'@echo off\r\n"{sys.executable}" "{mock_cli}" %*\r\n', encoding="utf-8")
            else:
                shim.write_text(f'#!/bin/sh\n"{sys.executable}" "{mock_cli}" "$@"\n', encoding="utf-8")
                shim.chmod(0o755)

            src = root / "pack-note.md"
            src.write_text("# Pack Note\n\nBody.\n", encoding="utf-8")
            outcome = catalog_single_file(src, assets, palace, mount_id="my-pack", pcos_cmd=str(shim))
            self.assertIsNotNone(outcome.ingest)
            self.assertTrue(outcome.ingest.ok)
            forwarded = json.loads(argv_log.read_text(encoding="utf-8"))
            self.assertIn("--mount", forwarded)
            idx = forwarded.index("--mount")
            self.assertEqual(forwarded[idx + 1], "my-pack")


if __name__ == "__main__":
    unittest.main()
