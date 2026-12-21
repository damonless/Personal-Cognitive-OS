"""Unit tests for lossless Canonical IR, Fact Ledger, symmetric sub-vault locking, and stage."""

import json
from pathlib import Path
import subprocess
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
from cataloging_workbench.ingest_bridge import resolve_pcos_command
from cataloging_workbench.ir_extractor import extract_canonical_ir
from cataloging_workbench.stage_probe import stage_raw_file
from cataloging_workbench.vault_locker import lock_asset


class StageAndFidelityTest(unittest.TestCase):
    def _seed_palace_docs_and_tools(self, palace: Path) -> None:
        (palace / "20-Packs" / "work-pack" / "domains").mkdir(parents=True, exist_ok=True)
        (palace / "20-Packs" / "work-pack" / "domains" / "energy-law.md").write_text(
            "---\nid: energy-law\ntype: domain\ntitle: 能量控制规律\nstatus: active\nupdated: 2026-12-20\n"
            "summary: Core priority matrix.\nvisibility: employer\ntags: [energy, 能量控制]\n---\n"
            "# 能量控制规律\n\nCore priority matrix for 能量控制.\n",
            encoding="utf-8",
        )
        (palace / "00-Personal" / "80-Domains").mkdir(parents=True, exist_ok=True)
        (palace / "00-Personal" / "80-Domains" / "personal-law.md").write_text(
            "---\nid: personal-law\ntype: domain\ntitle: 个人能量笔记\nstatus: active\nupdated: 2026-12-20\n"
            "summary: Personal energy law notes.\nvisibility: personal\ntags: [energy, 能量规范]\n---\n"
            "# 个人能量笔记\n\nPersonal notes on 能量规范.\n",
            encoding="utf-8",
        )
        emp_tool = palace / "20-Packs" / "work-pack" / "capabilities" / "tools" / "energy-calc"
        emp_tool.mkdir(parents=True, exist_ok=True)
        (emp_tool / "manifest.json").write_text(
            json.dumps({"id": "energy-calc", "description": "能量控制 priority calculator"}, ensure_ascii=False),
            encoding="utf-8",
        )
        per_tool = palace / "00-Personal" / "90-Capabilities" / "tools" / "personal-helper"
        per_tool.mkdir(parents=True, exist_ok=True)
        (per_tool / "manifest.json").write_text(
            json.dumps({"id": "personal-helper", "description": "个人能量笔记 helper"}, ensure_ascii=False),
            encoding="utf-8",
        )

    def _init_symmetric_vaults(self, root: Path) -> tuple[Path, Path]:
        assets, palace = root / "assets", root / "palace"
        (assets / "00-Personal" / "10-Documents").mkdir(parents=True, exist_ok=True)
        (assets / "20-Packs" / "work-pack" / "10-Documents").mkdir(parents=True, exist_ok=True)
        (assets / "manifest.yaml").write_bytes(
            b"schema_version: 1\nvault_id: sym-test\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries: []\n"
        )
        (palace / ".pcos").mkdir(parents=True, exist_ok=True)
        (palace / "palace.yaml").write_text(
            "\n".join([
                "schema_version: 1", "palace_id: sym", "owner_ring: ring-0", "owner_root_rel_path: 00-Personal",
                "asset_policy:", "  employer_allowed_schemes: [local, feishu]",
                "  personal_allowed_schemes: [local, feishu, gdrive]", "  max_git_file_bytes: 2097152",
                "mounts:", "  - id: work-pack", "    ring: ring-2", "    mode: ro", "    enabled: true",
                "    rel_path: 20-Packs/work-pack", "    visibility: employer",
                "indexing:", "  auto_hydrate_human_notes: true",
                "  strict_validate_agent_writes: true", "  trash_retention_days: 30",
            ]) + "\n",
            encoding="utf-8",
        )
        self._seed_palace_docs_and_tools(palace)
        try:
            cmd = [*resolve_pcos_command(), "index", "--palace", str(palace), "--rebuild", "--json"]
        except FileNotFoundError as exc:
            self.fail(f"Cannot run real pcos index --rebuild (build packages/cli first): {exc}")
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)
        self.assertEqual(proc.returncode, 0, msg=proc.stderr or proc.stdout)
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
            self.assertTrue(any(c["doc_key"] == "work-pack:energy-law" for c in r1["peer_cards"]))
            self.assertTrue(any(t["tool_id"] == "energy-calc" for t in r1["recommended_tools"]))

            r_personal = stage_raw_file(
                external_src, assets, palace, mount_id="ring0", visibility="personal", dry_run=True,
            )
            self.assertEqual([c for c in r_personal["peer_cards"] if c["doc_key"].startswith("work-pack:")], [])
            self.assertEqual([t for t in r_personal["recommended_tools"] if t["tool_id"] == "energy-calc"], [])
            self.assertTrue(any(c["doc_key"] == "ring0:personal-law" for c in r_personal["peer_cards"]))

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

            # Fail-closed YAML check: visibility listed before id must still block employer mount under personal mode
            orig_yaml = (palace / "palace.yaml").read_text(encoding="utf-8")
            try:
                (palace / "palace.yaml").write_text(
                    "schema_version: 1\npalace_id: sym\nowner_root_rel_path: 00-Personal\nmounts:\n  - visibility: employer\n    id: work-pack\n    rel_path: C:/forbidden\n",
                    encoding="utf-8",
                )
                leak_check = stage_raw_file(external_src, assets, palace, mount_id="work-pack", visibility="personal", dry_run=True)
                self.assertEqual([c for c in leak_check["peer_cards"] if c["doc_key"].startswith("work-pack:")], [])
                from cataloging_workbench.stage_probe import _probe_tools
                self.assertEqual(_probe_tools(palace, ["energy"], mount_id="work-pack", visibility="employer"), [])
            finally:
                (palace / "palace.yaml").write_text(orig_yaml, encoding="utf-8")

    def test_negative_thresholds_and_bounded_ir_blank_row_break(self) -> None:
        from unittest.mock import patch
        from cataloging_workbench.ir_extractor import MAX_CONSECUTIVE_BLANK_ROWS, MAX_IR_COLS, MAX_IR_ROWS

        ledger = extract_fact_ledger(
            "| Param | Spec |\n| --- | --- |\n"
            "| TempMin | >= -40°C |\n"
            "| ColdLimit | <= -20℃ |\n"
            "| NegRail | < -10V |\n"
            "| Drift | >= -15.5% |\n"
            "| PosRail | >= +5V |\n",
            "ast-neg",
        )
        triples = {(it.get("comparator"), it["value"], it.get("unit")) for it in ledger["items"]}
        self.assertIn((">=", "-40", "°C"), triples)
        self.assertIn(("<=", "-20", "℃"), triples)
        self.assertIn(("<", "-10", "V"), triples)
        self.assertIn((">=", "-15.5", "%"), triples)
        self.assertIn((">=", "5", "V"), triples)

        class _FakeFontColor:
            rgb = "FFFF0000"

        class _FakeFont:
            color = _FakeFontColor()

        class _FakeCell:
            def __init__(self, value, red=False):
                self.value = value
                self.font = _FakeFont() if red else None

        class _FakeMergedRanges:
            ranges: list = []

        class _FakeSheet:
            max_row = 1_048_576
            max_column = 300
            merged_cells = _FakeMergedRanges()

            def __init__(self) -> None:
                self.iter_kwargs: dict = {}
                self.yielded_rows = 0

            def iter_rows(self, **kwargs):
                self.iter_kwargs = kwargs
                for r in range(1, kwargs["max_row"] + 1):
                    self.yielded_rows = r
                    if r == 1:
                        yield [_FakeCell("Signal"), _FakeCell("Limit")]
                    elif r == 2:
                        yield [_FakeCell("Neg"), _FakeCell(">= -40°C", red=True)]
                    else:
                        yield [_FakeCell(None), _FakeCell(None)]

        fake_ws = _FakeSheet()

        class _FakeWb:
            sheetnames = ["Huge"]

            def __getitem__(self, _name: str):
                return fake_ws

            def close(self) -> None:
                pass

        with tempfile.TemporaryDirectory() as tmp:
            dummy = Path(tmp) / "huge.xlsx"
            dummy.write_bytes(b"placeholder")
            with patch("openpyxl.load_workbook", return_value=_FakeWb()):
                ir = extract_canonical_ir(dummy)
        self.assertEqual(fake_ws.iter_kwargs["max_row"], MAX_IR_ROWS)
        self.assertEqual(fake_ws.iter_kwargs["max_col"], MAX_IR_COLS)
        self.assertEqual(fake_ws.yielded_rows, 2 + MAX_CONSECUTIVE_BLANK_ROWS)
        self.assertIn("[REV_RED] >= -40°C", ir.markdown)
        self.assertEqual(ir.metadata["row_count"], 2)


if __name__ == "__main__":
    unittest.main()
