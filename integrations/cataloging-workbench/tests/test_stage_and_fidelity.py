"""Unit tests for lossless Canonical IR, Fact Ledger, symmetric sub-vault locking, and stage."""

import json
from pathlib import Path
import sqlite3
import sys
import tempfile
import unittest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

import openpyxl  # type: ignore[import-not-found]
from openpyxl.styles import Font  # type: ignore[import-not-found]

from cataloging_workbench.cli import main as cli_main
from cataloging_workbench.fact_ledger import extract_fact_ledger
from cataloging_workbench.ir_extractor import extract_canonical_ir
from cataloging_workbench.stage_probe import stage_raw_file
from cataloging_workbench.vault_locker import lock_asset


class StageAndFidelityTest(unittest.TestCase):
    def _init_symmetric_vaults(self, root: Path) -> tuple[Path, Path]:
        assets = root / "assets"
        palace = root / "palace"
        (assets / "00-Personal" / "10-Documents").mkdir(parents=True, exist_ok=True)
        (assets / "20-Packs" / "work-pack" / "10-Documents").mkdir(parents=True, exist_ok=True)
        (assets / "manifest.yaml").write_bytes(
            b"schema_version: 1\nvault_id: sym-test\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries: []\n"
        )
        (palace / ".pcos").mkdir(parents=True, exist_ok=True)
        (palace / "palace.yaml").write_text(
            "schema_version: 1\npalace_id: sym\nmounts:\n  - id: work-pack\n    rel_path: 20-Packs/work-pack\n",
            encoding="utf-8",
        )
        conn = sqlite3.connect(str(palace / ".pcos" / "palace.db"))
        conn.execute(
            "CREATE TABLE documents (doc_key TEXT, title TEXT, rel_path TEXT, summary TEXT, status TEXT, effective_ring TEXT)"
        )
        conn.execute(
            "INSERT INTO documents VALUES (?, ?, ?, ?, 'active', 'ring-2')",
            ("work-pack:energy-law", "能量控制规律", "domains/energy-law.md", "Core priority matrix."),
        )
        conn.commit()
        conn.close()
        return assets, palace

    def test_lossless_600_row_xlsx_merged_multiline_red_and_ledger(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            xlsx = Path(tmp) / "matrix_spec.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "PriorityMatrix"
            ws.append(["ModeGroup", "Condition", "Limit"])
            ws.merge_cells("A2:A4")
            ws["A2"] = "GroupA"
            ws["B2"] = "Line1\nLine2"
            ws["C2"] = "Vbus <= 48V"
            ws["C2"].font = Font(color="FFFF0000")
            ws["B3"] = "Normal"
            ws["C3"] = "Reg 0x104A"
            ws["B4"] = "Trip"
            ws["C4"] = "Iout >= 12.5A"
            for i in range(5, 606):
                ws.append([f"G{i}", f"Cond{i}", f"Val{i}"])
            wb.save(str(xlsx))

            ir = extract_canonical_ir(xlsx)
            self.assertIn("Val605", ir.markdown)
            self.assertIn("Line1<br>Line2", ir.markdown)
            self.assertIn("[REV_RED] Vbus <= 48V", ir.markdown)
            self.assertEqual(ir.markdown.count("| GroupA |"), 3)
            self.assertEqual(ir.metadata["row_count"], 605)
            self.assertGreaterEqual(ir.metadata["red_revision_cells"], 1)

            ledger = extract_fact_ledger(ir.markdown, "ast-test")
            items = ledger["items"]
            self.assertTrue(any(it.get("comparator") == "<=" and it["value"] == "48" and it.get("unit") == "V" for it in items))
            self.assertTrue(any(it.get("comparator") == ">=" and it["value"] == "12.5" and it.get("unit") == "A" for it in items))
            self.assertTrue(any(it["value"].lower() == "0x104a" for it in items))

    def test_symmetric_subvault_copy_idempotent_and_stage_cli(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            assets, palace = self._init_symmetric_vaults(root)
            external_src = root / "desktop_copy" / "能量规范.md"
            external_src.parent.mkdir()
            external_src.write_text("# 能量控制\n\nVth <= 27.2V\n", encoding="utf-8")

            r1 = stage_raw_file(external_src, assets, palace, mount_id="work-pack", visibility="employer")
            self.assertTrue(external_src.is_file(), "External source file must be copied, never deleted")
            self.assertTrue(r1["asset_rel_path"].startswith("20-Packs/work-pack/10-Documents/"))
            self.assertIn("20-Packs/work-pack/10-Documents/", r1["asset_uri"])
            self.assertTrue(Path(r1["ir_path"]).is_file())
            self.assertTrue(Path(r1["ledger_path"]).is_file())
            self.assertEqual(r1["peer_cards"][0]["doc_key"], "work-pack:energy-law")

            r2 = stage_raw_file(external_src, assets, palace, mount_id="work-pack", visibility="employer")
            self.assertEqual(r1["asset_id"], r2["asset_id"])

            p_file = root / "personal_note.md"
            p_file.write_text("# Personal\n\nT <= 50ms\n", encoding="utf-8")
            rec = lock_asset(p_file, assets, mount_id="ring0", palace_root=palace)
            self.assertTrue(rec.rel_path.startswith("00-Personal/10-Documents/"))
            self.assertTrue(p_file.is_file())

            rc = cli_main([
                "stage", str(external_src), "--assets", str(assets), "--palace", str(palace),
                "--mount", "work-pack", "--visibility", "employer", "--dry-run", "--json",
            ])
            self.assertEqual(rc, 0)
            self.assertEqual(json.loads(Path(r1["ledger_path"]).read_text(encoding="utf-8"))["asset_id"], r1["asset_id"])


if __name__ == "__main__":
    unittest.main()
