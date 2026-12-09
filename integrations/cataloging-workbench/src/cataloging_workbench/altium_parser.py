"""Generic Altium hardware text, BOM, and schematic metadata parser."""

import csv
import io
import re
from pathlib import Path
from typing import Any

CAD_TEXT_EXTS = frozenset({".prjpcb", ".net", ".rep", ".drc", ".bomdoc", ".sch"})
BOM_COL_HINTS = frozenset({
    "comment", "value", "footprint", "package", "quantity", "qty", "description", "mpn",
})
RATING_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:[kKmMuUnNpP]?(?:ohm|Ω|F|H)|[mMkK]?[VWA]|%)\b", re.IGNORECASE
)
PKG_RE = re.compile(r"\b(?:SMD|SMT|Through-Hole|0201|0402|0603|0805|1206|SOT-\d+|SOIC-\d+|QFP-\d+|BGA)\b", re.IGNORECASE)


def _read_text_prefix(path: Path, limit: int = 8192) -> str:
    try:
        data = path.read_bytes()[:limit]
        if b"\x00" in data:
            return ""
        return data.decode("utf-8", errors="replace")
    except OSError:
        return ""


def _detect_bom_delimiter(lines: list[str]) -> str | None:
    for line in lines[:10]:
        low = line.lower()
        if "designator" in low and any(h in low for h in BOM_COL_HINTS):
            if "\t" in line:
                return "\t"
            if "," in line:
                return ","
            if ";" in line:
                return ";"
            return "|" if "|" in line else "whitespace"
    return None


def is_hardware_text_file(path: Path) -> bool:
    """Return True if file is generic CAD metadata, Altium ASCII schematic, or text BOM."""
    ext = path.suffix.lower()
    if ext in CAD_TEXT_EXTS:
        return True
    head = _read_text_prefix(path)
    if not head:
        return False
    if ext == ".schdoc":
        return "|RECORD=" in head or "HEADER=Protel" in head
    if ext in {".csv", ".tsv", ".txt"}:
        return "|RECORD=" in head or _detect_bom_delimiter(head.splitlines()) is not None
    return False


def parse_altium_schematic_ascii(text: str) -> dict[str, Any]:
    """Parse pipe-delimited `|RECORD=...` records from Altium ASCII schematic text."""
    record_counts: dict[str, int] = {}
    designators: list[str] = []
    components: list[str] = []
    nets: list[str] = []
    for raw in text.splitlines():
        if "|RECORD=" not in raw:
            continue
        fields = {
            k.strip().upper(): v.strip()
            for part in raw.split("|") if "=" in part
            for k, v in [part.split("=", 1)]
        }
        rec = fields.get("RECORD", "unknown")
        record_counts[rec] = record_counts.get(rec, 0) + 1
        if rec == "34" and fields.get("TEXT"):
            designators.append(fields["TEXT"])
        elif rec == "1":
            label = fields.get("LIBREFERENCE") or fields.get("DESIGNITEMID") or fields.get("COMMENT")
            if label:
                components.append(label)
        elif rec == "25" and fields.get("TEXT"):
            nets.append(fields["TEXT"])
    return {
        "kind": "altium_ascii_schematic",
        "record_counts": record_counts,
        "designators": sorted(set(designators)),
        "components": sorted(set(components)),
        "nets": sorted(set(nets)),
    }


def _split_bom_rows(lines: list[str], delim: str) -> list[list[str]]:
    if delim == "whitespace":
        return [re.split(r"\s{2,}", ln.strip()) for ln in lines if ln.strip()]
    return [row for row in csv.reader(io.StringIO("\n".join(lines)), delimiter=delim) if any(c.strip() for c in row)]


def parse_generic_bom(text: str, delimiter: str | None = None) -> dict[str, Any]:
    """Parse generic BOM table rows and extract passive/package specs without vendor hardcoding."""
    lines = [ln for ln in text.splitlines() if ln.strip()]
    delim = delimiter or _detect_bom_delimiter(lines) or ","
    rows = _split_bom_rows(lines, delim)
    header_idx = next(
        (i for i, r in enumerate(rows[:10]) if any("designator" in c.lower() for c in r)), 0
    )
    headers = [c.strip() for c in rows[header_idx]] if rows else []
    data_rows = rows[header_idx + 1:] if rows else []
    ratings = sorted({m.group(0) for r in data_rows for m in RATING_RE.finditer(" ".join(r))})
    packages = sorted({m.group(0).upper() for r in data_rows for m in PKG_RE.finditer(" ".join(r))})
    return {
        "kind": "generic_bom",
        "headers": headers,
        "row_count": len(data_rows),
        "rows": data_rows[:50],
        "ratings": ratings[:40],
        "packages": packages[:30],
    }


def parse_cad_project_metadata(text: str, ext: str) -> dict[str, Any]:
    """Parse .prjpcb, .net, .rep, .drc, or .bomdoc text metadata."""
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    docs = [ln.split("=", 1)[1].strip() for ln in lines if ln.lower().startswith("documentpath=")]
    warnings = [ln for ln in lines if any(k in ln.lower() for k in ("warning", "error", "violation"))]
    kv_pairs = [ln for ln in lines if "=" in ln and not ln.startswith("[")][:30]
    return {
        "kind": f"cad_{ext.lstrip('.')}",
        "line_count": len(lines),
        "documents": docs[:50],
        "diagnostics": warnings[:30],
        "properties": kv_pairs,
    }


def _format_bom_markdown(parsed: dict[str, Any]) -> str:
    headers = parsed["headers"] or ["Col1"]
    width = len(headers)
    lines = [
        f"- **BOM Rows**: {parsed['row_count']}",
        f"- **Detected Packages**: {', '.join(parsed['packages']) or 'none'}",
        f"- **Detected Ratings**: {', '.join(parsed['ratings']) or 'none'}",
        "",
        "| " + " | ".join(headers) + " |",
        "| " + " | ".join(["---"] * width) + " |",
    ]
    for row in parsed["rows"]:
        padded = [c.replace("|", "\\|").strip() for c in (row + [""] * width)[:width]]
        lines.append("| " + " | ".join(padded) + " |")
    return "\n".join(lines)


def extract_hardware_markdown(path: Path) -> tuple[str, dict[str, Any], float]:
    """Extract hardware text metadata into concise Markdown with confidence score."""
    text = path.read_text(encoding="utf-8", errors="replace")
    if "|RECORD=" in text:
        parsed = parse_altium_schematic_ascii(text)
        md = "\n".join([
            "### Altium ASCII Schematic Summary",
            f"- **Designators ({len(parsed['designators'])})**: {', '.join(parsed['designators'][:30]) or 'none'}",
            f"- **Components ({len(parsed['components'])})**: {', '.join(parsed['components'][:30]) or 'none'}",
            f"- **Nets ({len(parsed['nets'])})**: {', '.join(parsed['nets'][:30]) or 'none'}",
        ])
        return md, parsed, 0.88
    if _detect_bom_delimiter(text.splitlines()) is not None:
        parsed = parse_generic_bom(text)
        return _format_bom_markdown(parsed), parsed, 0.90
    parsed = parse_cad_project_metadata(text, path.suffix.lower())
    lines = [f"### CAD Metadata ({parsed['kind']})", f"- **Lines**: {parsed['line_count']}"]
    if parsed["documents"]:
        lines.append("- **Documents**: " + ", ".join(parsed["documents"]))
    if parsed["diagnostics"]:
        lines.extend(["", "#### Diagnostics", *[f"- {d}" for d in parsed["diagnostics"][:15]]])
    elif parsed["properties"]:
        lines.extend(["", "#### Properties", *[f"- `{p}`" for p in parsed["properties"][:20]]])
    return "\n".join(lines), parsed, 0.80
