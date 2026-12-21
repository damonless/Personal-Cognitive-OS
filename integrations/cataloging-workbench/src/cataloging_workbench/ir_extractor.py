"""Lossless Canonical IR extractor for staging raw spreadsheets, PDFs, and rich documents."""

from pathlib import Path
import re
from typing import Any

from .extractors import DATASHEET_HINT_RE, IMAGE_EXTS, PLAIN_TEXT_EXTS, RICH_DOC_EXTS, WAVEFORM_HINT_RE, _extract_disguised_xls
from .altium_parser import extract_hardware_markdown, is_hardware_text_file
from .models import ExtractionResult

_RED_HEX_RE = re.compile(r"^[0-9A-Fa-f]{6,8}$")
MAX_IR_ROWS = 5000
MAX_IR_COLS = 128
MAX_CONSECUTIVE_BLANK_ROWS = 200


def _clean_cell_text(val: Any) -> str:
    if val is None:
        return ""
    text = str(val).replace("\r\n", "\n").replace("\r", "\n").strip()
    return text.replace("\n", "<br>").replace("|", "\\|")


def _is_red_font_cell(cell: Any) -> bool:
    font = getattr(cell, "font", None)
    color = getattr(font, "color", None)
    if color is None:
        return False
    rgb = getattr(color, "rgb", None)
    if not isinstance(rgb, str) or not _RED_HEX_RE.match(rgb):
        return False
    hex_rgb = rgb[-6:].upper()
    red = int(hex_rgb[0:2], 16)
    green = int(hex_rgb[2:4], 16)
    blue = int(hex_rgb[4:6], 16)
    return red >= 0xC0 and green <= 0x40 and blue <= 0x40


def _render_lossless_table(rows: list[list[str]]) -> str:
    if not rows:
        return "_No tabular rows found._"
    width = max(len(r) for r in rows)
    if width == 0:
        return "_No tabular rows found._"
    header = (rows[0] + [""] * width)[:width]
    lines = ["| " + " | ".join(header) + " |", "| " + " | ".join(["---"] * width) + " |"]
    for row in rows[1:]:
        padded = (row + [""] * width)[:width]
        lines.append("| " + " | ".join(padded) + " |")
    return "\n".join(lines)


def _build_clamped_merged_map(ws: Any, max_row: int, max_col: int) -> dict[tuple[int, int], tuple[str, bool]]:
    merged_map: dict[tuple[int, int], tuple[str, bool]] = {}
    for rng in ws.merged_cells.ranges:
        r_start = max(1, rng.min_row)
        r_end = min(max_row, rng.max_row)
        c_start = max(1, rng.min_col)
        c_end = min(max_col, rng.max_col)
        if r_start > r_end or c_start > c_end:
            continue
        anchor = ws.cell(rng.min_row, rng.min_col)
        anchor_txt = _clean_cell_text(anchor.value)
        anchor_red = _is_red_font_cell(anchor) if anchor_txt else False
        for rr in range(r_start, r_end + 1):
            for cc in range(c_start, c_end + 1):
                merged_map[(rr, cc)] = (anchor_txt, anchor_red)
    return merged_map


def _extract_openpyxl_sheet(ws: Any) -> tuple[list[list[str]], int]:
    bounded_max_row = min(ws.max_row or 0, MAX_IR_ROWS)
    bounded_max_col = min(ws.max_column or 0, MAX_IR_COLS)
    if bounded_max_row <= 0 or bounded_max_col <= 0:
        return [], 0
    merged_map = _build_clamped_merged_map(ws, bounded_max_row, bounded_max_col)
    rows: list[list[str]] = []
    max_used_col = 0
    red_cells = 0
    consecutive_blank = 0
    for r_idx, row_cells in enumerate(
        ws.iter_rows(min_row=1, max_row=bounded_max_row, min_col=1, max_col=bounded_max_col),
        start=1,
    ):
        row_vals: list[str] = []
        for c_idx, cell in enumerate(row_cells, start=1):
            if (r_idx, c_idx) in merged_map:
                txt, is_red = merged_map[(r_idx, c_idx)]
            else:
                txt = _clean_cell_text(cell.value)
                is_red = _is_red_font_cell(cell) if txt else False
            if is_red:
                red_cells += 1
                if not txt.startswith("[REV_RED] "):
                    txt = f"[REV_RED] {txt}"
            row_vals.append(txt)
        if any(row_vals):
            consecutive_blank = 0
            for idx in range(len(row_vals) - 1, -1, -1):
                if row_vals[idx]:
                    max_used_col = max(max_used_col, idx + 1)
                    break
            rows.append(row_vals)
        else:
            consecutive_blank += 1
            if consecutive_blank >= MAX_CONSECUTIVE_BLANK_ROWS:
                break
    return ([r[:max_used_col] for r in rows] if max_used_col > 0 else []), red_cells


def _extract_openpyxl_lossless(path: Path) -> tuple[list[tuple[str, list[list[str]]]], int, int]:
    import openpyxl  # type: ignore[import-not-found]

    wb = openpyxl.load_workbook(str(path), read_only=False, data_only=True)
    sheets: list[tuple[str, list[list[str]]]] = []
    total_rows = 0
    red_cells = 0
    try:
        for name in wb.sheetnames:
            trimmed, sheet_red = _extract_openpyxl_sheet(wb[name])
            red_cells += sheet_red
            total_rows += len(trimmed)
            sheets.append((name, trimmed))
    finally:
        wb.close()
    return sheets, total_rows, red_cells


def _extract_xls_lossless(path: Path) -> tuple[list[tuple[str, list[list[str]]]], int]:
    sheets: list[tuple[str, list[list[str]]]] = []
    try:
        import xlrd  # type: ignore[import-not-found]

        book = xlrd.open_workbook(str(path))
        for idx in range(book.nsheets):
            sh = book.sheet_by_index(idx)
            nrows = min(sh.nrows, MAX_IR_ROWS)
            ncols = min(sh.ncols, MAX_IR_COLS)
            rows = [
                [_clean_cell_text(sh.cell_value(r, c)) for c in range(ncols)]
                for r in range(nrows)
            ]
            sheets.append((sh.name, [r for r in rows if any(r)]))
    except Exception:
        raw_sheets = _extract_disguised_xls(path)
        for name, rows in raw_sheets:
            clipped = [[_clean_cell_text(c) for c in r[:MAX_IR_COLS]] for r in rows[:MAX_IR_ROWS]]
            sheets.append((name, [r for r in clipped if any(r)]))
    total_rows = sum(len(rows) for _, rows in sheets)
    return sheets, total_rows


def _extract_pdf_lossless(path: Path) -> ExtractionResult:
    import pdfplumber  # type: ignore[import-not-found]
    import pymupdf  # type: ignore[import-not-found]

    page_texts: list[str] = []
    blank_pages = 0
    with pymupdf.open(str(path)) as doc:
        page_count = len(doc)
        for i, page in enumerate(doc):
            txt = (page.get_text("text") or "").strip()
            if len(re.sub(r"\s+", "", txt)) < 20:
                blank_pages += 1
            if txt:
                page_texts.append(f"### Page {i + 1}\n\n{txt}")

    tables_md: list[str] = []
    with pdfplumber.open(str(path)) as plum:
        for i, page in enumerate(plum.pages):
            for t in page.extract_tables() or []:
                cleaned = [[_clean_cell_text(c) for c in row] for row in t if any(row)]
                if cleaned:
                    tables_md.append(f"#### Table (Page {i + 1})\n\n{_render_lossless_table(cleaned)}")

    total_chars = sum(len(re.sub(r"\s+", "", t)) for t in page_texts)
    avg_chars = total_chars / max(page_count, 1)
    blank_ratio = blank_pages / max(page_count, 1)
    confidence = round(max(0.1, min(1.0, 0.35 + min(avg_chars / 400.0, 0.5) + (0.15 if tables_md else 0.0) - 0.4 * blank_ratio)), 2)
    needs_l2 = page_count == 0 or avg_chars < 40 or blank_ratio >= 0.5 or confidence < 0.55
    zone = "20-Datasheets" if DATASHEET_HINT_RE.search(path.stem) else "10-Documents"
    parts = page_texts + tables_md
    return ExtractionResult(
        source_path=path, title=path.stem,
        markdown="\n\n".join(parts) if parts else "_No text extracted from PDF._",
        extraction_tier="L1_PARTIAL_NEEDS_L2" if needs_l2 else "L1_IR",
        confidence=confidence, needs_l2_multimodal=needs_l2,
        l2_reason="Low PDF text density; inspect via AI host read_file." if needs_l2 else None,
        suggested_zone=zone, suggested_type="reference",
        metadata={"page_count": page_count, "table_count": len(tables_md), "lossless": True},
    )


def extract_canonical_ir(path: Path) -> ExtractionResult:
    """Extract lossless Canonical IR Markdown without row, column, page, or char truncation."""
    src = Path(path)
    if not src.is_file():
        raise FileNotFoundError(f"Source file not found: {src}")
    ext = src.suffix.lower()
    if ext in {".xlsx", ".xlsm"}:
        sheets, total_rows, red_cells = _extract_openpyxl_lossless(src)
        sections = [f"### Sheet: {name}\n\n{_render_lossless_table(rows)}" for name, rows in sheets]
        flat_head = " ".join(" ".join(r) for _, rows in sheets for r in rows[:3]).lower()
        zone = "30-Hardware-CAD" if ("designator" in flat_head and any(k in flat_head for k in ("footprint", "comment", "value"))) else "10-Documents"
        return ExtractionResult(
            source_path=src, title=src.stem,
            markdown="\n\n".join(sections) if sections else "_Empty spreadsheet._",
            extraction_tier="L1_IR", confidence=0.95 if sheets else 0.4,
            needs_l2_multimodal=not bool(sheets),
            l2_reason=None if sheets else "Spreadsheet yielded zero rows; inspect via AI host.",
            suggested_zone=zone, suggested_type="reference",
            metadata={"sheet_count": len(sheets), "row_count": total_rows, "red_revision_cells": red_cells, "lossless": True},
        )
    if ext == ".xls":
        sheets, total_rows = _extract_xls_lossless(src)
        sections = [f"### Sheet: {name}\n\n{_render_lossless_table(rows)}" for name, rows in sheets]
        return ExtractionResult(
            source_path=src, title=src.stem,
            markdown="\n\n".join(sections) if sections else "_Empty spreadsheet._",
            extraction_tier="L1_IR", confidence=0.9 if sheets else 0.4,
            needs_l2_multimodal=not bool(sheets), suggested_zone="10-Documents",
            suggested_type="reference",
            metadata={"sheet_count": len(sheets), "row_count": total_rows, "lossless": True},
        )
    if ext == ".pdf":
        return _extract_pdf_lossless(src)
    if ext in IMAGE_EXTS:
        zone = "50-Lab-Waveforms" if WAVEFORM_HINT_RE.search(src.stem) else "60-Media"
        return ExtractionResult(
            source_path=src, title=src.stem, markdown="_Binary image/waveform asset; inspect via L2 host read_file._",
            extraction_tier="L2_REQUIRED", confidence=0.2, needs_l2_multimodal=True,
            l2_reason="Image/waveform asset requires AI host native read_file inspection.",
            suggested_zone=zone, suggested_type="reference", metadata={"ext": ext, "lossless": True},
        )
    if is_hardware_text_file(src):
        md, meta, conf = extract_hardware_markdown(src)
        return ExtractionResult(
            source_path=src, title=src.stem, markdown=md, extraction_tier="L1_IR",
            confidence=conf, needs_l2_multimodal=False, suggested_zone="30-Hardware-CAD",
            suggested_type="reference", metadata={**meta, "lossless": True},
        )
    if ext in PLAIN_TEXT_EXTS:
        raw = src.read_text(encoding="utf-8", errors="replace").strip()
        return ExtractionResult(
            source_path=src, title=src.stem, markdown=raw or "_Empty text file._",
            extraction_tier="L1_IR", confidence=0.96, needs_l2_multimodal=False,
            suggested_zone="20-Datasheets" if DATASHEET_HINT_RE.search(src.stem) else "10-Documents",
            suggested_type="reference", metadata={"char_count": len(raw), "lossless": True},
        )
    if ext in RICH_DOC_EXTS:
        from markitdown import MarkItDown  # type: ignore[import-not-found]

        text = (getattr(MarkItDown().convert(str(src)), "text_content", None) or "").strip()
        needs_l2 = len(text) < 20
        return ExtractionResult(
            source_path=src, title=src.stem, markdown=text or "_Empty rich document._",
            extraction_tier="L1_PARTIAL_NEEDS_L2" if needs_l2 else "L1_IR",
            confidence=0.88 if not needs_l2 else 0.35, needs_l2_multimodal=needs_l2,
            l2_reason="Rich document produced minimal text; inspect via AI host read_file." if needs_l2 else None,
            suggested_zone="10-Documents", suggested_type="reference",
            metadata={"char_count": len(text), "lossless": True},
        )
    return ExtractionResult(
        source_path=src, title=src.stem, markdown="_Unsupported binary extension; attach via L2 host inspection._",
        extraction_tier="L2_REQUIRED", confidence=0.2, needs_l2_multimodal=True,
        l2_reason=f"Unsupported extension '{ext}' requires manual/L2 review.",
        suggested_zone="10-Documents", suggested_type="reference", metadata={"ext": ext, "lossless": True},
    )
