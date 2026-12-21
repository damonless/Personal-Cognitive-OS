"""Stage raw files into cold assets + .pcos/staging/ and probe active peer cards/tools."""

import json
from pathlib import Path
import re
import sqlite3
from typing import Any
from urllib.parse import quote

from .fact_ledger import extract_fact_ledger
from .ir_extractor import extract_canonical_ir
from .vault_locker import lock_asset

_TOKEN_RE = re.compile(r"[A-Za-z0-9]{2,}|[\u4e00-\u9fff]{2,}")


def _build_asset_uri(rel_path: str) -> str:
    clean = rel_path.replace("\\", "/").lstrip("/")
    encoded = [quote(seg, safe="-._~") for seg in clean.split("/") if seg]
    return f"local://${{ASSETS_ROOT}}/{'/'.join(encoded)}"


def _extract_probe_terms(stem: str, ir_markdown: str) -> list[str]:
    headings = [ln.lstrip("#").strip() for ln in ir_markdown.splitlines() if ln.startswith("#")][:8]
    raw_text = f"{stem} {' '.join(headings)}"
    terms: list[str] = []
    seen: set[str] = set()
    for tok in _TOKEN_RE.findall(raw_text):
        low = tok.lower()
        if low in {"sheet", "table", "page", "rev", "red"}:
            continue
        if len(tok) > 2 and re.fullmatch(r"[\u4e00-\u9fff]+", tok):
            for i in range(len(tok) - 1):
                bi = tok[i:i + 2]
                if bi not in seen:
                    seen.add(bi)
                    terms.append(bi)
        elif low not in seen:
            seen.add(low)
            terms.append(low)
    return terms[:24]


def _probe_peer_cards(palace_root: Path, terms: list[str], limit: int = 8) -> list[dict[str, str]]:
    db_path = palace_root / ".pcos" / "palace.db"
    if not db_path.is_file() or not terms:
        return []
    uri = f"file:{db_path.as_posix()}?mode=ro"
    try:
        conn = sqlite3.connect(uri, uri=True, timeout=2.0)
        try:
            rows = conn.execute(
                "SELECT doc_key, title, rel_path, summary FROM documents "
                "WHERE status = 'active' AND effective_ring IN ('ring-1', 'ring-2')"
            ).fetchall()
        finally:
            conn.close()
    except sqlite3.Error:
        return []

    scored: list[tuple[int, dict[str, str]]] = []
    for doc_key, title, rel_path, summary in rows:
        hay = f"{doc_key} {title} {rel_path} {summary}".lower()
        hits = sum(1 for t in terms if t in hay)
        if hits > 0:
            scored.append((hits, {
                "doc_key": str(doc_key),
                "title": str(title),
                "rel_path": str(rel_path),
                "summary": str(summary)[:120],
            }))
    scored.sort(key=lambda pair: (-pair[0], pair[1]["doc_key"]))
    return [item for _, item in scored[:limit]]


def _probe_tools(palace_root: Path, terms: list[str]) -> list[dict[str, str]]:
    candidates: list[Path] = []
    for pat in ("00-Personal/90-Capabilities/tools/*/manifest.json", "90-Capabilities/tools/*/manifest.json", "20-Packs/*/capabilities/tools/*/manifest.json"):
        candidates.extend(palace_root.glob(pat))
    scored: list[tuple[int, dict[str, str]]] = []
    for mf in candidates:
        try:
            data = json.loads(mf.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            continue
        tid = str(data.get("id") or data.get("tool_id") or mf.parent.name)
        desc = str(data.get("description") or "")[:180]
        hay = f"{tid} {desc} {mf.parent.name}".lower()
        hits = sum(1 for t in terms if t in hay)
        if hits > 0:
            scored.append((hits, {"tool_id": tid, "description": desc}))
    scored.sort(key=lambda pair: (-pair[0], pair[1]["tool_id"]))
    return [item for _, item in scored[:5]]


def stage_raw_file(
    source_path: Path,
    assets_root: Path,
    palace_root: Path,
    *,
    mount_id: str = "ring0",
    zone: str | None = None,
    visibility: str = "personal",
    dry_run: bool = False,
) -> dict[str, Any]:
    """Lock/copy raw source, emit lossless IR + Fact Ledger to .pcos/staging/, and probe peers."""
    src = Path(source_path)
    assets = Path(assets_root)
    palace = Path(palace_root)
    ir = extract_canonical_ir(src)
    asset = lock_asset(
        src, assets, zone=zone, suggested_zone=ir.suggested_zone,
        dry_run=dry_run, mount_id=mount_id, palace_root=palace,
    )
    ledger = extract_fact_ledger(ir.markdown, asset.asset_id)
    staging_dir = palace / ".pcos" / "staging"
    ir_path = staging_dir / f"{asset.asset_id}.ir.md"
    ledger_path = staging_dir / f"{asset.asset_id}.ledger.json"
    if not dry_run:
        staging_dir.mkdir(parents=True, exist_ok=True)
        ir_path.write_bytes(ir.markdown.replace("\r\n", "\n").encode("utf-8"))
        ledger_path.write_bytes((json.dumps(ledger, ensure_ascii=False, indent=2) + "\n").encode("utf-8"))

    terms = _extract_probe_terms(src.stem, ir.markdown)
    return {
        "ok": True,
        "dry_run": dry_run,
        "asset_id": asset.asset_id,
        "asset_rel_path": asset.rel_path,
        "asset_uri": _build_asset_uri(asset.rel_path),
        "mount_id": mount_id,
        "visibility": visibility,
        "sha256": asset.sha256,
        "bytes": asset.bytes,
        "extraction_tier": ir.extraction_tier,
        "metadata": ir.metadata,
        "ir_path": str(ir_path),
        "ledger_path": str(ledger_path),
        "fact_count": len(ledger["items"]),
        "peer_cards": _probe_peer_cards(palace, terms),
        "recommended_tools": _probe_tools(palace, terms),
    }
