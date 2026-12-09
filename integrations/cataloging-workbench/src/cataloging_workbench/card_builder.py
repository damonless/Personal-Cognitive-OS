"""Core 6 Markdown draft card builder with PCOS-YAML-1.0 frontmatter."""

from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re
from typing import Any
from urllib.parse import quote

from .models import DraftCard, ExtractionResult, LockedAssetRecord

CORE_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{1,127}$")
VALID_VISIBILITIES = frozenset({"personal", "employer", "public"})


def build_local_asset_uri(rel_path: str, root_var: str = "ASSETS_ROOT") -> str:
    """Build RFC-3986 percent-encoded `local://${ASSETS_ROOT}/...` URI from POSIX rel_path."""
    clean = rel_path.replace("\\", "/").lstrip("/")
    encoded_segments = [quote(seg, safe="-._~") for seg in clean.split("/") if seg]
    return f"local://${{{root_var}}}/{'/'.join(encoded_segments)}"


def derive_doc_id(
    stem: str, content_seed: str, updated: str | None = None, now: datetime | None = None,
) -> str:
    """Derive schema-valid ID matching `packages/cli/src/commands/ingest.ts`."""
    cleaned = re.sub(r"[^a-z0-9._-]+", "-", stem.lower())
    cleaned = re.sub(r"^[^a-z0-9]+|[-_.]+$", "", cleaned)[:128]
    cleaned = re.sub(r"[-_.]+$", "", cleaned)
    if CORE_ID_RE.match(cleaned):
        return cleaned
    match = re.match(r"^(\d{4})-(\d{2})-(\d{2})", updated or "")
    ymd = f"{match.group(1)}{match.group(2)}{match.group(3)}" if match else (now or datetime.now(timezone.utc)).strftime("%Y%m%d")
    clean_seed = content_seed.replace("\r\n", "\n")
    short_sha = hashlib.sha256(f"{stem}\0{clean_seed}".encode("utf-8")).hexdigest()[:8]
    return f"doc-{ymd}-{short_sha}"


def build_clean_summary(raw_text: str, title: str, max_len: int = 120) -> str:
    """Produce a single-line clean summary guaranteed to have length 1..max_len."""
    for line in raw_text.splitlines():
        stripped = re.sub(r"^[#>*`\-\s]+", "", line).strip()
        if not stripped or stripped.startswith(("|", "_")):
            continue
        collapsed = re.sub(r"\s+", " ", stripped)
        if len(collapsed) >= 8:
            return collapsed[:max_len].rstrip()
    fallback = re.sub(r"\s+", " ", title).strip() or "Cataloged asset"
    return fallback[:max_len].rstrip() or "Cataloged asset"


def _yaml_quote(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")
    return f'"{escaped}"'


def _render_frontmatter(fm: dict[str, Any]) -> str:
    tags_yaml = ", ".join(_yaml_quote(t) for t in fm["tags"])
    refs_yaml = ", ".join(_yaml_quote(r) for r in fm["asset_refs"])
    ext_cat = fm["ext"]["cataloging"]
    l2_flag = "true" if ext_cat["needs_l2_multimodal"] else "false"
    return "\n".join([
        "---",
        f'id: {_yaml_quote(fm["id"])}', f'type: {_yaml_quote(fm["type"])}',
        f'title: {_yaml_quote(fm["title"])}', f'status: {_yaml_quote(fm["status"])}',
        f'updated: {_yaml_quote(fm["updated"])}', f'summary: {_yaml_quote(fm["summary"])}',
        f"tags: [{tags_yaml}]", f'visibility: {_yaml_quote(fm["visibility"])}',
        f'editable: {_yaml_quote(fm["editable"])}', f"asset_refs: [{refs_yaml}]",
        "ext:", "  cataloging:",
        f'    extraction_tier: {_yaml_quote(str(ext_cat["extraction_tier"]))}',
        f'    confidence: {ext_cat["confidence"]}',
        f"    needs_l2_multimodal: {l2_flag}",
        f'    asset_id: {_yaml_quote(str(ext_cat["asset_id"]))}',
        "---",
    ])


def _render_card_body(title: str, extraction: ExtractionResult, asset: LockedAssetRecord, asset_uri: str) -> str:
    lines = [
        f"# {title}", "", "| Field | Value |", "| :--- | :--- |",
        f"| Asset ID | `{asset.asset_id}` |", f"| Zone | `{asset.zone}` |",
        f"| Asset URI | `{asset_uri}` |", f"| SHA-256 | `{asset.sha256}` |",
        f"| Bytes | `{asset.bytes}` |",
        f"| Extraction Tier | `{extraction.extraction_tier}` (confidence={extraction.confidence:.2f}) |",
    ]
    if extraction.needs_l2_multimodal:
        reason = extraction.l2_reason or "Low L1 extraction confidence; inspect asset visually."
        lines.extend([
            "", "> [!IMPORTANT] L2 Multimodal Handoff Required", f"> {reason}",
            f"> Inspect original asset via AI host native `read_file`: `${{ASSETS_ROOT}}/{asset.rel_path}` (`{asset_uri}`).",
        ])
    lines.extend(["", "## Extracted Content", "", extraction.markdown.strip()])
    return "\n".join(lines).rstrip() + "\n"


def build_draft_card(
    extraction: ExtractionResult,
    asset: LockedAssetRecord,
    doc_type: str | None = None,
    visibility: str = "personal",
    tags: tuple[str, ...] = (),
    updated: str | None = None,
) -> DraftCard:
    """Build a Core 6 compliant Markdown draft card referencing the locked asset URI."""
    if visibility not in VALID_VISIBILITIES:
        raise ValueError(f"Invalid visibility: {visibility}")
    eff_updated = updated or datetime.now(timezone.utc).strftime("%Y-%m-%d")
    eff_type = doc_type or extraction.suggested_type or "reference"
    asset_uri = build_local_asset_uri(asset.rel_path)
    title = (extraction.title.strip() or Path(asset.rel_path).stem)[:200]
    summary = build_clean_summary(extraction.markdown, title)
    doc_id = derive_doc_id(Path(asset.rel_path).stem, extraction.markdown, updated=eff_updated)
    merged_tags = tuple(dict.fromkeys([*(tags or ("cataloged",)), asset.zone.lower()]))
    fm: dict[str, Any] = {
        "id": doc_id, "type": eff_type, "title": title, "status": "active",
        "updated": eff_updated, "summary": summary, "tags": list(merged_tags),
        "visibility": visibility, "editable": "human-owned", "asset_refs": [asset_uri],
        "ext": {"cataloging": {
            "extraction_tier": extraction.extraction_tier,
            "confidence": round(float(extraction.confidence), 2),
            "needs_l2_multimodal": bool(extraction.needs_l2_multimodal),
            "asset_id": asset.asset_id,
        }},
    }
    full_md = f"{_render_frontmatter(fm)}\n\n{_render_card_body(title, extraction, asset, asset_uri)}"
    return DraftCard(
        doc_id=doc_id, title=title, doc_type=eff_type, summary=summary,
        tags=merged_tags, asset_uri=asset_uri, markdown=full_md, frontmatter=fm,
    )
