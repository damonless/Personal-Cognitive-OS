"""Dynamic-fixture unit tests for L1/L2 extractors and Altium hardware parser."""

from pathlib import Path
import sys
import tempfile
import unittest

SRC_DIR = Path(__file__).resolve().parents[1] / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))

from cataloging_workbench.extractors import extract_document


class ExtractorsTest(unittest.TestCase):
    def test_pdf_text_vs_scanned_l2_escalation(self) -> None:
        import pymupdf  # type: ignore[import-not-found]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            rich_pdf = tmp_dir / "controller-datasheet.pdf"
            doc = pymupdf.open()
            page = doc.new_page()
            page.insert_text((72, 72), "System Architecture Overview\n" + ("Pin electrical characteristic specification table entry. " * 8))
            doc.save(str(rich_pdf))
            doc.close()

            res_rich = extract_document(rich_pdf)
            self.assertEqual(res_rich.extraction_tier, "L1")
            self.assertFalse(res_rich.needs_l2_multimodal)
            self.assertGreaterEqual(res_rich.confidence, 0.55)
            self.assertEqual(res_rich.suggested_zone, "20-Datasheets")

            blank_pdf = tmp_dir / "scanned.pdf"
            doc2 = pymupdf.open()
            doc2.new_page()
            doc2.save(str(blank_pdf))
            doc2.close()

            res_blank = extract_document(blank_pdf)
            self.assertTrue(res_blank.needs_l2_multimodal)
            self.assertEqual(res_blank.extraction_tier, "L1_PARTIAL_NEEDS_L2")
            self.assertIsNotNone(res_blank.l2_reason)

    def test_spreadsheets_and_disguised_xls_fallbacks(self) -> None:
        import openpyxl  # type: ignore[import-not-found]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            xlsx = tmp_dir / "metrics.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "Summary"
            ws.append(["Metric", "Value"])
            ws.append(["Efficiency", "96.5%"])
            wb.save(str(xlsx))

            res_xlsx = extract_document(xlsx)
            self.assertEqual(res_xlsx.extraction_tier, "L1")
            self.assertIn("Efficiency", res_xlsx.markdown)

            html_xls = tmp_dir / "export_table.xls"
            html_xls.write_text("<html><body><table><tr><th>Item</th><th>Qty</th></tr><tr><td>R1</td><td>10</td></tr></table></body></html>", encoding="utf-8")
            res_html = extract_document(html_xls)
            self.assertIn("R1", res_html.markdown)

            xml_xls = tmp_dir / "spreadsheetml.xls"
            xml_xls.write_text(
                '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"><Worksheet ss:Name="BOM" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet"><Table><Row><Cell><Data>Designator</Data></Cell><Cell><Data>Footprint</Data></Cell></Row><Row><Cell><Data>C1</Data></Cell><Cell><Data>0603</Data></Cell></Row></Table></Worksheet></Workbook>',
                encoding="utf-8",
            )
            res_xml = extract_document(xml_xls)
            self.assertEqual(res_xml.suggested_zone, "30-Hardware-CAD")
            self.assertIn("0603", res_xml.markdown)

    def test_altium_ascii_bom_and_waveform_l2(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            sch = tmp_dir / "power_stage.schdoc"
            sch.write_text("|HEADER=Protel for Windows - Schematic Capture\n|RECORD=1|LIBREFERENCE=RES_0603\n|RECORD=34|TEXT=R12\n|RECORD=25|TEXT=VBUS_SENSE\n", encoding="utf-8")
            res_sch = extract_document(sch)
            self.assertEqual(res_sch.suggested_zone, "30-Hardware-CAD")
            self.assertIn("R12", res_sch.markdown)
            self.assertIn("VBUS_SENSE", res_sch.markdown)

            bom = tmp_dir / "board_bom.csv"
            bom.write_text("Designator,Comment,Footprint,Quantity\nR1,10kOhm 1%,0603 SMD,2\nC1,100nF 50V,0805,4\n", encoding="utf-8")
            res_bom = extract_document(bom)
            self.assertEqual(res_bom.suggested_zone, "30-Hardware-CAD")
            self.assertIn("0603", res_bom.markdown)
            self.assertIn("50V", res_bom.markdown)

            png = tmp_dir / "scope_waveform_ch1.png"
            png.write_bytes(b"\x89PNG\r\n\x1a\n")
            res_png = extract_document(png)
            self.assertTrue(res_png.needs_l2_multimodal)
            self.assertEqual(res_png.extraction_tier, "L2_REQUIRED")
            self.assertEqual(res_png.confidence, 0.2)
            self.assertEqual(res_png.suggested_zone, "50-Lab-Waveforms")

    def test_truncation_notices_and_metadata(self) -> None:
        import openpyxl  # type: ignore[import-not-found]
        import pymupdf  # type: ignore[import-not-found]
        with tempfile.TemporaryDirectory() as tmp:
            tmp_dir = Path(tmp)
            big_xlsx = tmp_dir / "wide_tall.xlsx"
            wb = openpyxl.Workbook()
            ws = wb.active
            ws.title = "S1"
            for r in range(1, 85):
                ws.append([f"C{r}_{c}" for c in range(1, 15)])
            wb.save(str(big_xlsx))
            res_xlsx = extract_document(big_xlsx)
            self.assertTrue(res_xlsx.metadata.get("truncated"))
            self.assertIn("Truncated", res_xlsx.markdown)

            big_pdf = tmp_dir / "many_pages.pdf"
            doc = pymupdf.open()
            for p in range(22):
                page = doc.new_page()
                page.insert_text((72, 72), f"Page {p + 1} engineering specification body text entry.")
            doc.save(str(big_pdf))
            doc.close()
            res_pdf = extract_document(big_pdf)
            self.assertTrue(res_pdf.metadata.get("truncated"))
            self.assertIn("Truncated PDF content", res_pdf.markdown)

            big_txt = tmp_dir / "long_log.txt"
            big_txt.write_text("A" * 40500, encoding="utf-8")
            res_txt = extract_document(big_txt)
            self.assertTrue(res_txt.metadata.get("truncated"))
            self.assertIn("Truncated 500 additional chars", res_txt.markdown)


if __name__ == "__main__":
    unittest.main()
