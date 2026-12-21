"""L1 lightweight CPU extraction router with confidence scoring and L2 handoff flags."""

from html.parser import HTMLParser
import re
from pathlib import Path
import xml.etree.ElementTree as ET

from .altium_parser import extract_hardware_markdown, is_hardware_text_file
from .models import ExtractionResult

IMAGE_EXTS = frozenset({".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tif", ".tiff"})
PLAIN_TEXT_EXTS = frozenset({".md", ".txt", ".csv", ".tsv", ".json", ".yaml", ".yml"})
RICH_DOC_EXTS = frozenset({".docx", ".pptx", ".html", ".htm"})
WAVEFORM_HINT_RE = re.compile(r"(waveform|scope|osc|capture|trace|signal|timing)", re.IGNORECASE)
DATASHEET_HINT_RE = re.compile(r"(datasheet|specification|spec|pinout|electrical|manual)", re.IGNORECASE)


class _HtmlTableParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.rows: list[list[str]] = []
        self._row: list[str] | None = None
        self._cell: list[str] | None = None

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        t = tag.lower()
        if t == "tr":
            self._row = []
        elif t in {"td", "th"} and self._row is not None:
            self._cell = []

    def handle_data(self, data: str) -> None:
        if self._cell is not None:
            self._cell.append(data)

    def handle_endtag(self, tag: str) -> None:
        t = tag.lower()
        if t in {"td", "th"} and self._row is not None and self._cell is not None:
            self._row.append(" ".join("".join(self._cell).split()))
            self._cell = None
        elif t == "tr" and self._row is not None:
            if any(self._row):
                self.rows.append(self._row)
            self._row = None


def _render_md_table_checked(rows: list[list[str]], max_rows: int = 60, max_cols: int = 12) -> tuple[str, bool]:
    if not rows:
        return "_No tabular rows found._", False
    clipped = [r[:max_cols] for r in rows[:max_rows]]
    width = max(len(r) for r in clipped)
    header = [c.replace("|", "\\|") for c in (clipped[0] + [""] * width)[:width]]
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join(["---"] * width) + " |"]
    for row in clipped[1:]:
        cells = [c.replace("|", "\\|") for c in (row + [""] * width)[:width]]
        lines.append("| " + " | ".join(cells) + " |")
    rows_clipped = len(rows) > max_rows
    cols_clipped = any(len(r) > max_cols for r in rows)
    if rows_clipped:
        lines.append(f"\n_Truncated {len(rows) - max_rows} additional rows._")
    if cols_clipped:
        lines.append(f"\n_Truncated columns beyond {max_cols}._")
    return "\n".join(lines), (rows_clipped or cols_clipped)


def _render_md_table(rows: list[list[str]], max_rows: int = 60, max_cols: int = 12) -> str:
    return _render_md_table_checked(rows, max_rows=max_rows, max_cols=max_cols)[0]


def _extract_pdf_tables(path: Path, trunc_reasons: list[str]) -> list[str]:
    import pdfplumber  # type: ignore[import-not-found]

    tables_md: list[str] = []
    with pdfplumber.open(str(path)) as plum:
        if len(plum.pages) > 15:
            trunc_reasons.append(f"table_pages {len(plum.pages)}>15")
        for i, page in enumerate(plum.pages[:15]):
            for t in page.extract_tables() or []:
                cleaned = [[(c or "").strip() for c in row] for row in t if any(row)]
                if cleaned:
                    tbl_md, tbl_trunc = _render_md_table_checked(cleaned, 30, 10)
                    if tbl_trunc and "table_cells" not in trunc_reasons:
                        trunc_reasons.append("table_cells")
                    tables_md.append(f"#### Table (Page {i + 1})\n\n{tbl_md}")
    return tables_md


def _extract_pdf(path: Path) -> ExtractionResult:
    import pymupdf  # type: ignore[import-not-found]

    page_texts: list[str] = []
    blank_pages = 0
    trunc_reasons: list[str] = []
    with pymupdf.open(str(path)) as doc:
        page_count = len(doc)
        if page_count > 20:
            trunc_reasons.append(f"pages {page_count}>20")
        for i, page in enumerate(doc):
            txt = (page.get_text("text") or "").strip()
            if len(re.sub(r"\s+", "", txt)) < 20:
                blank_pages += 1
            if i < 20 and txt:
                if len(txt) > 3000 and "page_chars>3000" not in trunc_reasons:
                    trunc_reasons.append("page_chars>3000")
                page_texts.append(f"### Page {i + 1}\n\n{txt[:3000]}")
    tables_md = _extract_pdf_tables(path, trunc_reasons)
    total_chars = sum(len(re.sub(r"\s+", "", t)) for t in page_texts)
    avg_chars, blank_ratio = total_chars / max(page_count, 1), blank_pages / max(page_count, 1)
    confidence = round(max(0.1, min(1.0, 0.35 + min(avg_chars / 400.0, 0.5) + (0.15 if tables_md else 0.0) - 0.4 * blank_ratio)), 2)
    needs_l2 = page_count == 0 or avg_chars < 40 or blank_ratio >= 0.5 or confidence < 0.55
    if len(page_texts) > 10:
        trunc_reasons.append(f"body_pages {len(page_texts)}>10")
    if len(tables_md) > 6:
        trunc_reasons.append(f"tables {len(tables_md)}>6")
    truncated = bool(trunc_reasons)
    markdown = "\n\n".join(page_texts[:10] + tables_md[:6]) if (page_texts or tables_md) else "_No L1 text extracted from PDF._"
    if truncated:
        markdown += f"\n\n_Truncated PDF content ({', '.join(trunc_reasons)})._"
    return ExtractionResult(
        source_path=path, title=path.stem, markdown=markdown,
        extraction_tier="L1_PARTIAL_NEEDS_L2" if needs_l2 else "L1", confidence=confidence, needs_l2_multimodal=needs_l2,
        l2_reason=f"Low PDF text density ({avg_chars:.1f} chars/page, blank_ratio={blank_ratio:.2f}); inspect via AI host read_file." if needs_l2 else None,
        suggested_zone="20-Datasheets" if DATASHEET_HINT_RE.search(path.stem) else "10-Documents", suggested_type="reference",
        metadata={"page_count": page_count, "avg_chars_per_page": round(avg_chars, 1), "blank_ratio": round(blank_ratio, 2), "truncated": truncated},
    )


def _extract_disguised_xls(path: Path) -> list[tuple[str, list[list[str]]]]:
    text = path.read_text(encoding="utf-8", errors="replace")
    stripped = text.lstrip()
    if "<Workbook" in stripped[:1000] or "<Worksheet" in stripped[:1000]:
        root = ET.fromstring(text)
        sheets: list[tuple[str, list[list[str]]]] = []
        for ws in root.iter():
            if ws.tag.endswith("Worksheet"):
                name = next((v for k, v in ws.attrib.items() if k.endswith("Name")), "Sheet1")
                rows: list[list[str]] = []
                for row_el in ws.iter():
                    if row_el.tag.endswith("Row"):
                        rows.append(["".join(cell.itertext()).strip() for cell in row_el if cell.tag.endswith("Cell")])
                sheets.append((name, [r for r in rows if any(r)]))
        if sheets:
            return sheets
    parser = _HtmlTableParser()
    parser.feed(text)
    return [("Sheet1", parser.rows)] if parser.rows else []


def _read_spreadsheet_sheets(path: Path, ext: str, trunc_reasons: list[str]) -> list[tuple[str, list[list[str]]]]:
    sheets: list[tuple[str, list[list[str]]]] = []
    if ext in {".xlsx", ".xlsm"}:
        import openpyxl  # type: ignore[import-not-found]
        wb = openpyxl.load_workbook(str(path), read_only=True, data_only=True)
        try:
            if len(wb.sheetnames) > 10:
                trunc_reasons.append(f"sheets {len(wb.sheetnames)}>10")
            for name in wb.sheetnames[:10]:
                ws = wb[name]
                raw_rows = list(ws.iter_rows(max_row=81, max_col=13, values_only=True))
                if len(raw_rows) > 80 or (ws.max_row or 0) > 80:
                    trunc_reasons.append("rows>80")
                if (ws.max_column or 0) > 12 or any(len(r) > 12 for r in raw_rows):
                    trunc_reasons.append("cols>12")
                rows = [["" if c is None else str(c).strip() for c in r[:12]] for r in raw_rows[:80]]
                sheets.append((name, [r for r in rows if any(r)]))
        finally:
            wb.close()
        return sheets
    try:
        import xlrd  # type: ignore[import-not-found]
        book = xlrd.open_workbook(str(path))
        if book.nsheets > 10:
            trunc_reasons.append(f"sheets {book.nsheets}>10")
        for idx in range(min(book.nsheets, 10)):
            sh = book.sheet_by_index(idx)
            if sh.nrows > 80:
                trunc_reasons.append("rows>80")
            if sh.ncols > 12:
                trunc_reasons.append("cols>12")
            rows = [[str(sh.cell_value(r, c)).strip() for c in range(min(sh.ncols, 12))] for r in range(min(sh.nrows, 80))]
            sheets.append((sh.name, [r for r in rows if any(r)]))
        return sheets
    except Exception:
        raw_sheets = _extract_disguised_xls(path)
        if len(raw_sheets) > 10:
            trunc_reasons.append(f"sheets {len(raw_sheets)}>10")
        return raw_sheets[:10]


def _extract_spreadsheet(path: Path) -> ExtractionResult:
    trunc_reasons: list[str] = []
    sheets = _read_spreadsheet_sheets(path, path.suffix.lower(), trunc_reasons)
    sections: list[str] = []
    for name, rows in sheets:
        tbl_md, tbl_trunc = _render_md_table_checked(rows)
        if tbl_trunc:
            trunc_reasons.append("table_preview")
        sections.append(f"### Sheet: {name}\n\n{tbl_md}")
    dedup_reasons = list(dict.fromkeys(trunc_reasons))
    truncated = bool(dedup_reasons)
    if truncated:
        sections.append(f"_Truncated spreadsheet content ({', '.join(dedup_reasons)})._")
    flat_head = " ".join(" ".join(r) for _, rows in sheets for r in rows[:3]).lower()
    zone = "30-Hardware-CAD" if ("designator" in flat_head and any(k in flat_head for k in ("footprint", "comment", "value"))) else "10-Documents"
    return ExtractionResult(
        source_path=path, title=path.stem,
        markdown="\n\n".join(sections) if sections else "_Empty spreadsheet._",
        extraction_tier="L1", confidence=0.88 if sheets else 0.50,
        needs_l2_multimodal=not bool(sheets),
        l2_reason=None if sheets else "Spreadsheet yielded zero rows; inspect via AI host.",
        suggested_zone=zone, suggested_type="reference",
        metadata={"sheet_count": len(sheets), "truncated": truncated},
    )


def _extract_plain_text(path: Path) -> ExtractionResult:
    raw = path.read_text(encoding="utf-8", errors="replace")
    truncated = len(raw) > 40000
    clipped = raw[:40000] + (f"\n\n_Truncated {len(raw) - 40000} additional chars (limit 40000)._" if truncated else "")
    return ExtractionResult(
        source_path=path,
        title=path.stem,
        markdown=clipped.strip() or "_Empty text file._",
        extraction_tier="L1",
        confidence=0.92,
        needs_l2_multimodal=False,
        suggested_zone="20-Datasheets" if DATASHEET_HINT_RE.search(path.stem) else "10-Documents",
        suggested_type="reference",
        metadata={"char_count": len(raw), "truncated": truncated},
    )


def _extract_rich_doc(path: Path) -> ExtractionResult:
    from markitdown import MarkItDown  # type: ignore[import-not-found]
    res = MarkItDown().convert(str(path))
    text = (getattr(res, "text_content", None) or "").strip()
    needs_l2 = len(text) < 20
    truncated = len(text) > 40000
    clipped = text[:40000] + (f"\n\n_Truncated {len(text) - 40000} additional chars (limit 40000)._" if truncated else "")
    return ExtractionResult(
        source_path=path,
        title=path.stem,
        markdown=clipped or "_Empty rich document._",
        extraction_tier="L1_PARTIAL_NEEDS_L2" if needs_l2 else "L1",
        confidence=0.85 if not needs_l2 else 0.35,
        needs_l2_multimodal=needs_l2,
        l2_reason="Rich document produced minimal L1 text; inspect via AI host read_file." if needs_l2 else None,
        suggested_zone="10-Documents",
        suggested_type="reference",
        metadata={"char_count": len(text), "truncated": truncated},
    )


def extract_document(path: Path) -> ExtractionResult:
    """Route heterogeneous input document through L1 extraction with L2 escalation flags."""
    src = Path(path)
    if not src.is_file():
        raise FileNotFoundError(f"Source file not found: {src}")
    ext = src.suffix.lower()
    if ext in IMAGE_EXTS:
        zone = "50-Lab-Waveforms" if WAVEFORM_HINT_RE.search(src.stem) else "60-Media"
        return ExtractionResult(
            source_path=src,
            title=src.stem,
            markdown="_Binary image/waveform asset; see L2 multimodal handoff instructions._",
            extraction_tier="L2_REQUIRED",
            confidence=0.2,
            needs_l2_multimodal=True,
            l2_reason="Image/waveform asset requires AI host native read_file inspection.",
            suggested_zone=zone,
            suggested_type="reference",
            metadata={"ext": ext},
        )
    if ext == ".pdf":
        return _extract_pdf(src)
    if ext in {".xlsx", ".xlsm", ".xls"}:
        return _extract_spreadsheet(src)
    if is_hardware_text_file(src):
        md, meta, conf = extract_hardware_markdown(src)
        return ExtractionResult(
            source_path=src, title=src.stem, markdown=md, extraction_tier="L1",
            confidence=conf, needs_l2_multimodal=False, suggested_zone="30-Hardware-CAD",
            suggested_type="reference", metadata=meta,
        )
    if ext in PLAIN_TEXT_EXTS:
        return _extract_plain_text(src)
    if ext in RICH_DOC_EXTS:
        return _extract_rich_doc(src)
    return ExtractionResult(
        source_path=src,
        title=src.stem,
        markdown="_Unsupported binary extension; attach via L2 host inspection._",
        extraction_tier="L2_REQUIRED",
        confidence=0.2,
        needs_l2_multimodal=True,
        l2_reason=f"Unsupported extension '{ext}' requires manual/L2 review.",
        suggested_zone="10-Documents",
        suggested_type="reference",
        metadata={"ext": ext},
    )
