"""Stage raw files into cold assets + .pcos/staging/ and probe active peer cards/tools."""

import json
from pathlib import Path
import re
import subprocess
from typing import Any
from urllib.parse import quote

from .fact_ledger import extract_fact_ledger
from .ingest_bridge import resolve_pcos_command
from .ir_extractor import extract_canonical_ir
from .vault_locker import lock_asset

_TOKEN_RE = re.compile(r"[A-Za-z0-9]{2,}|[\u4e00-\u9fff]{2,}")
_TOP_SECTION_RE = re.compile(r"^([A-Za-z0-9_]+):\s*(?:#.*)?$")
_MOUNT_KEY_RE = re.compile(r"^\s*-\s+(['\"]?)([A-Za-z0-9_]+)\1\s*:\s*(.*)$")
_MOUNT_KV_RE = re.compile(r"^\s+(['\"]?)([A-Za-z0-9_]+)\1\s*:\s*(.*)$")
_DRIVE_ABS_RE = re.compile(r"^[A-Za-z]:")
_ALLOWED_MOUNT_KEYS = {"id", "visibility", "rel_path", "tools_dir", "enabled"}
_NON_EMPLOYER_VIS = {"personal", "public"}


def _unquote_yaml_scalar(raw: str) -> str:
    s = raw.strip()
    if len(s) >= 2 and s[0] in {'"', "'"} and s[0] in s[1:]:
        return s[1:s.find(s[0], 1)]
    if " #" in s:
        s = s.split(" #", 1)[0]
    elif s.startswith("#"):
        return ""
    return s.strip()


def _parse_palace_mounts(palace_root: Path) -> tuple[list[dict[str, str]], bool]:
    manifest = palace_root / "palace.yaml"
    if not manifest.is_file():
        return [], False
    try:
        text = manifest.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return [], True
    mounts: list[dict[str, str]] = []
    current: dict[str, str] | None = None
    in_mounts = False
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if not line[0].isspace():
            if current is not None:
                mounts.append(current)
                current = None
            top_m = _TOP_SECTION_RE.match(line)
            if top_m and top_m.group(1) == "mounts":
                in_mounts = True
            elif line.startswith("mounts:") and ("[" in line or "{" in line):
                return [], True
            else:
                in_mounts = False
            continue
        if not in_mounts:
            continue
        if stripped.startswith("{") or ("{" in stripped and stripped.startswith("-")):
            return [], True
        if stripped.startswith("- "):
            if current is not None:
                mounts.append(current)
            current = {}
            m_first = _MOUNT_KEY_RE.match(line)
            if m_first and m_first.group(2) in _ALLOWED_MOUNT_KEYS:
                current[m_first.group(2)] = _unquote_yaml_scalar(m_first.group(3))
            continue
        m_kv = _MOUNT_KV_RE.match(line)
        if current is not None and m_kv and m_kv.group(2) in _ALLOWED_MOUNT_KEYS:
            current[m_kv.group(2)] = _unquote_yaml_scalar(m_kv.group(3))
    if current is not None:
        mounts.append(current)
    return [m for m in mounts if m.get("id")], False


def _resolve_allowed_mounts(
    mounts: list[dict[str, str]],
    parse_failed: bool,
    mount_id: str,
    visibility: str,
) -> tuple[list[str], set[str]]:
    if parse_failed:
        return ["ring0"], {m["id"] for m in mounts if m.get("id")}
    non_employer_ids = {m["id"] for m in mounts if m.get("visibility") in _NON_EMPLOYER_VIS and m.get("id")}
    employer_ids = {m["id"] for m in mounts if m.get("id") and m["id"] not in non_employer_ids}
    if visibility != "employer" or mount_id == "ring0":
        if mount_id != "ring0" and mount_id in non_employer_ids:
            return [mount_id, "ring0"], employer_ids
        return ["ring0"], employer_ids
    return [mount_id, "ring0"], employer_ids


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


def _probe_peer_cards(
    palace_root: Path,
    terms: list[str],
    *,
    mount_id: str = "ring0",
    visibility: str = "personal",
    pcos_cmd: str | None = None,
    limit: int = 8,
) -> list[dict[str, str]]:
    if not terms:
        return []
    try:
        cmd_vec = resolve_pcos_command(pcos_cmd)
    except FileNotFoundError:
        return []
    mounts, parse_failed = _parse_palace_mounts(palace_root)
    allowed_mounts, employer_ids = _resolve_allowed_mounts(mounts, parse_failed, mount_id, visibility)
    allowed_set = set(allowed_mounts)
    cmd = [
        *cmd_vec, "search", "--palace", str(palace_root), "--level", "L1",
        "--query", " ".join(terms[:6]), "--rings", "ring-1,ring-2",
        "--mounts", ",".join(allowed_mounts), "--limit", str(limit), "--json",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", timeout=8, check=False)
        envelope = json.loads((proc.stdout or "").strip()) if proc.returncode == 0 and (proc.stdout or "").strip() else {}
    except (OSError, subprocess.SubprocessError, json.JSONDecodeError):
        return []
    if not isinstance(envelope, dict) or not envelope.get("ok"):
        return []
    results = envelope.get("data", {}).get("results", [])
    if not isinstance(results, list):
        return []
    cards: list[dict[str, str]] = []
    block_employer = visibility != "employer" or mount_id == "ring0"
    for item in results:
        if not isinstance(item, dict):
            continue
        doc_key = str(item.get("doc_key") or "")
        prefix = doc_key.split(":", 1)[0] if ":" in doc_key else ""
        if not doc_key or prefix not in allowed_set or (block_employer and prefix in employer_ids):
            continue
        cards.append({
            "doc_key": doc_key,
            "title": str(item.get("title") or ""),
            "rel_path": str(item.get("rel_path") or ""),
            "summary": str(item.get("summary") or "")[:120],
        })
    return cards[:limit]


def _probe_tools(
    palace_root: Path,
    terms: list[str],
    *,
    mount_id: str = "ring0",
    visibility: str = "personal",
) -> list[dict[str, str]]:
    candidates: list[Path] = []
    for pat in ("00-Personal/90-Capabilities/tools/*/manifest.json", "90-Capabilities/tools/*/manifest.json"):
        candidates.extend(palace_root.glob(pat))
    if visibility == "employer" and mount_id != "ring0":
        mounts, parse_failed = _parse_palace_mounts(palace_root)
        mount_entry = None if parse_failed else next((m for m in mounts if m.get("id") == mount_id), None)
        rel_path = (mount_entry.get("rel_path") if mount_entry else None) or f"20-Packs/{mount_id}"
        tools_dir = (mount_entry.get("tools_dir") if mount_entry else None) or "capabilities/tools"
        rel_clean = rel_path.replace("\\", "/").lstrip("/")
        tools_clean = tools_dir.replace("\\", "/").lstrip("/")
        is_rel_safe = (
            not _DRIVE_ABS_RE.match(rel_clean) and not _DRIVE_ABS_RE.match(tools_clean)
            and not Path(rel_clean).is_absolute() and not Path(tools_clean).is_absolute()
            and ".." not in Path(rel_clean).parts and ".." not in Path(tools_clean).parts
        )
        if is_rel_safe:
            root_resolved = palace_root.resolve()
            tools_root = (palace_root / rel_clean / tools_clean).resolve()
            if tools_root.is_relative_to(root_resolved):
                candidates.extend(tools_root.glob("*/manifest.json"))
    scored: list[tuple[int, dict[str, str]]] = []
    seen_paths: set[Path] = set()
    for mf in candidates:
        resolved = mf.resolve()
        if resolved in seen_paths:
            continue
        seen_paths.add(resolved)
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
    pcos_cmd: str | None = None,
) -> dict[str, Any]:
    """Lock/copy raw source, emit lossless IR + Fact Ledger to .pcos/staging/, and probe peers."""
    src, assets, palace = Path(source_path), Path(assets_root), Path(palace_root)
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
        "peer_cards": _probe_peer_cards(palace, terms, mount_id=mount_id, visibility=visibility, pcos_cmd=pcos_cmd),
        "recommended_tools": _probe_tools(palace, terms, mount_id=mount_id, visibility=visibility),
    }
