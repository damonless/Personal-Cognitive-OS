"""Immutable asset vault locking and manifest.yaml synchronization."""

from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re
import shutil
from typing import Any

from .models import LOCKABLE_ZONES, LockedAssetRecord

ASSET_ID_LINE_RE = re.compile(r'^\s*-\s+asset_id:\s*"?(.*?)"?\s*$')
REL_PATH_LINE_RE = re.compile(r'^\s+rel_path:\s*"?(.*?)"?\s*$')
_TOP_SECTION_RE = re.compile(r"^([A-Za-z0-9_]+):\s*(?:#.*)?$")
_MOUNT_FIRST_KV_RE = re.compile(r"^\s*-\s+(['\"]?)([A-Za-z0-9_]+)\1\s*:\s*(.*)$")
_MOUNT_KV_RE = re.compile(r"^\s+(['\"]?)([A-Za-z0-9_]+)\1\s*:\s*(.*)$")
_DRIVE_ABS_RE = re.compile(r"^[A-Za-z]:")
_STRICT_MOUNT_SCALAR_KEYS = frozenset({"id", "rel_path", "asset_root_id"})


class AssetCollisionError(FileExistsError):
    """Raised when locking an asset whose target path or rel_path already exists."""


def resolve_target_zone(explicit_zone: str | None, suggested_zone: str = "10-Documents") -> str:
    """Validate and select target lockable zone (10~60)."""
    zone = explicit_zone or suggested_zone
    if zone not in LOCKABLE_ZONES:
        raise ValueError(f"Zone '{zone}' must be one of: {', '.join(LOCKABLE_ZONES)}")
    return zone


def compute_file_sha256_and_size(path: Path) -> tuple[str, int]:
    """Stream file to compute lowercase hex SHA-256 and exact byte count."""
    digest = hashlib.sha256()
    total = 0
    with path.open("rb") as fh:
        while chunk := fh.read(65536):
            digest.update(chunk)
            total += len(chunk)
    return digest.hexdigest(), total


def _yaml_escape(value: str) -> str:
    return value.replace("\\", "\\\\").replace('"', '\\"').replace("\n", "\\n").replace("\r", "\\r").replace("\t", "\\t")


def _scan_manifest_entries(manifest_text: str) -> tuple[set[str], dict[str, tuple[str, str, int]]]:
    ids: set[str] = set()
    by_rel: dict[str, tuple[str, str, int]] = {}
    cur_id = ""
    cur_rel = ""
    cur_sha = ""
    cur_bytes = 0
    for line in manifest_text.splitlines():
        m_id = ASSET_ID_LINE_RE.match(line)
        if m_id:
            if cur_rel and cur_id:
                by_rel[cur_rel] = (cur_id, cur_sha, cur_bytes)
            cur_id = m_id.group(1)
            cur_rel = ""
            cur_sha = ""
            cur_bytes = 0
            ids.add(cur_id)
            continue
        m_rel = REL_PATH_LINE_RE.match(line)
        if m_rel:
            cur_rel = m_rel.group(1)
        m_sha = re.match(r'^\s+sha256:\s*"?([a-f0-9]{64})"?\s*$', line)
        if m_sha:
            cur_sha = m_sha.group(1)
        m_bytes = re.match(r"^\s+bytes:\s*(\d+)\s*$", line)
        if m_bytes:
            cur_bytes = int(m_bytes.group(1))
    if cur_rel and cur_id:
        by_rel[cur_rel] = (cur_id, cur_sha, cur_bytes)
    return ids, by_rel


def _unquote_mount_scalar(raw: str) -> str:
    s = raw.strip()
    if len(s) >= 2 and s[0] in {'"', "'"} and s[0] in s[1:]:
        return s[1:s.find(s[0], 1)]
    if " #" in s:
        s = s.split(" #", 1)[0]
    elif s.startswith("#"):
        return ""
    return s.strip()


def _consume_mount_line(
    line: str,
    mounts: list[dict[str, str]],
    state: dict[str, Any],
) -> bool:
    stripped = line.strip()
    indent = len(line) - len(line.lstrip(" "))
    item_indent = state["item_indent"]
    kv_indent = state["kv_indent"]
    if stripped.startswith("{") or stripped.startswith("["):
        return False
    if stripped == "-" or (stripped.startswith("- ") and (item_indent is None or indent == item_indent)):
        if stripped == "-" or "{" in stripped or "[" in stripped:
            return False
        state["item_indent"] = indent
        state["kv_indent"] = None
        if state["current"] is not None:
            mounts.append(state["current"])
        state["current"] = {}
        m_first = _MOUNT_FIRST_KV_RE.match(line)
        if m_first:
            state["current"][m_first.group(2)] = _unquote_mount_scalar(m_first.group(3))
        return True
    if state["current"] is None or (item_indent is not None and indent <= item_indent):
        return True
    if kv_indent is None:
        state["kv_indent"] = indent
        kv_indent = indent
    if indent > kv_indent:
        return True
    m_kv = _MOUNT_KV_RE.match(line)
    if m_kv and indent == kv_indent:
        key, raw_val = m_kv.group(2), m_kv.group(3).strip()
        if key in _STRICT_MOUNT_SCALAR_KEYS and ("{" in raw_val or "[" in raw_val):
            return False
        state["current"][key] = _unquote_mount_scalar(raw_val)
    return True


def _parse_palace_mounts(palace_yaml: Path) -> tuple[list[dict[str, str]], bool]:
    try:
        text = palace_yaml.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return [], True
    mounts: list[dict[str, str]] = []
    state: dict[str, Any] = {"current": None, "item_indent": None, "kv_indent": None}
    in_mounts = False
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        if not line[0].isspace():
            if state["current"] is not None:
                mounts.append(state["current"])
                state["current"] = None
            state["item_indent"] = None
            state["kv_indent"] = None
            if line.startswith("mounts:") and ("[" in line or "{" in line):
                return [], True
            top_m = _TOP_SECTION_RE.match(line)
            in_mounts = bool(top_m and top_m.group(1) == "mounts")
            continue
        if in_mounts and not _consume_mount_line(line, mounts, state):
            return [], True
    if state["current"] is not None:
        mounts.append(state["current"])
    return [m for m in mounts if m.get("id")], False


def _is_safe_mount_value(raw: str) -> bool:
    norm = raw.strip().replace("\\", "/")
    if not norm or "{" in norm or "[" in norm or norm.startswith("/") or _DRIVE_ABS_RE.match(norm):
        return False
    parts = [p for p in norm.split("/") if p]
    return bool(parts) and ".." not in parts and "." not in parts


def _resolve_subvault_prefix(assets_root: Path, mount_id: str, palace_root: Path | None) -> str:
    clean_mount = (mount_id or "ring0").strip()
    if clean_mount == "ring0":
        return "00-Personal/" if (assets_root / "00-Personal").is_dir() else ""
    if palace_root is not None:
        palace_yaml = palace_root / "palace.yaml"
        if palace_yaml.is_file():
            mounts, parse_failed = _parse_palace_mounts(palace_yaml)
            if not parse_failed:
                entry = next((m for m in mounts if m.get("id") == clean_mount), None)
                rel_raw = entry.get("rel_path", "") if entry else ""
                asset_root = entry.get("asset_root_id", "") if entry else ""
                asset_root_ok = (not asset_root) or _is_safe_mount_value(asset_root)
                if asset_root_ok and _is_safe_mount_value(rel_raw):
                    rel = "/".join(p for p in rel_raw.strip().replace("\\", "/").split("/") if p)
                    if (assets_root / rel).is_dir() or (assets_root / "20-Packs").is_dir():
                        return f"{rel}/"
    if (assets_root / "20-Packs" / clean_mount).is_dir() or (assets_root / "20-Packs").is_dir():
        return f"20-Packs/{clean_mount}/"
    return ""


def _is_inside_intake(src: Path, assets_root: Path) -> bool:
    try:
        rel_parts = src.resolve().relative_to(assets_root.resolve()).parts
    except ValueError:
        return False
    return "00-Intake" in rel_parts


def derive_asset_id(sha256: str, rel_path: str, existing_ids: set[str] | None = None) -> str:
    """Derive deterministic unique asset_id from content SHA-256 and rel_path."""
    path_tag = hashlib.sha256(rel_path.encode("utf-8")).hexdigest()[:4]
    base = f"ast-{sha256[:8]}-{path_tag}"
    used = existing_ids or set()
    if base not in used:
        return base
    suffix = 2
    while f"{base}-{suffix}" in used:
        suffix += 1
    return f"{base}-{suffix}"


def _format_manifest_entry(record: LockedAssetRecord) -> str:
    lines = [
        f'  - asset_id: "{_yaml_escape(record.asset_id)}"',
        f"    zone: {record.zone}",
        f'    rel_path: "{_yaml_escape(record.rel_path)}"',
        f'    sha256: "{record.sha256}"',
        f"    bytes: {record.bytes}",
        f'    ingested_at: "{_yaml_escape(record.ingested_at)}"',
        f'    source_origin: "{_yaml_escape(record.source_origin)}"',
    ]
    if record.palace_doc_ids:
        lines.append("    palace_doc_ids:")
        for doc_id in record.palace_doc_ids:
            lines.append(f'      - "{_yaml_escape(doc_id)}"')
    else:
        lines.append("    palace_doc_ids: []")
    sup = "null" if record.supersedes_asset_id is None else f'"{_yaml_escape(record.supersedes_asset_id)}"'
    lines.append(f"    supersedes_asset_id: {sup}")
    return "\n".join(lines) + "\n"


def _append_manifest_entry(manifest_path: Path, record: LockedAssetRecord) -> None:
    text = manifest_path.read_text(encoding="utf-8").replace("\r\n", "\n")
    entry_block = _format_manifest_entry(record)
    if re.search(r"^entries:\s*\[\]\s*$", text, flags=re.MULTILINE):
        replacement = "entries:\n" + entry_block.rstrip("\n")
        updated = re.sub(r"^entries:\s*\[\]\s*$", lambda _m: replacement, text, count=1, flags=re.MULTILINE)
        if not updated.endswith("\n"):
            updated += "\n"
    else:
        base = text if text.endswith("\n") else text + "\n"
        updated = base + entry_block
    manifest_path.write_bytes(updated.encode("utf-8"))


def lock_asset(
    source_path: Path,
    assets_root: Path,
    zone: str | None = None,
    suggested_zone: str = "10-Documents",
    dry_run: bool = False,
    source_origin: str = "cataloging-workbench",
    now: datetime | None = None,
    mount_id: str = "ring0",
    palace_root: Path | None = None,
) -> LockedAssetRecord:
    """Immutably lock an asset into `${ASSETS_ROOT}` (copying external files, moving intake)."""
    src = Path(source_path)
    root = Path(assets_root)
    if not src.is_file():
        raise FileNotFoundError(f"Source asset not found: {src}")
    target_zone = resolve_target_zone(zone, suggested_zone)
    prefix = _resolve_subvault_prefix(root, mount_id, palace_root)
    manifest_rel = f"{target_zone}/{src.name}"
    rel_path = f"{prefix}{manifest_rel}"
    dest = root / Path(rel_path)
    subvault_manifest = (root / Path(prefix) / "manifest.yaml") if prefix else None
    use_subvault_manifest = subvault_manifest is not None and subvault_manifest.is_file()
    manifest_path = subvault_manifest if use_subvault_manifest else (root / "manifest.yaml")
    entry_rel = manifest_rel if use_subvault_manifest else rel_path

    sha256, byte_len = compute_file_sha256_and_size(src)
    existing_ids: set[str] = set()
    existing_by_rel: dict[str, tuple[str, str, int]] = {}
    if manifest_path.is_file():
        existing_ids, existing_by_rel = _scan_manifest_entries(manifest_path.read_text(encoding="utf-8"))

    ts = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds").replace("+00:00", "Z")
    prev_entry = existing_by_rel.get(entry_rel) or existing_by_rel.get(rel_path)
    if dest.exists():
        dest_sha, dest_bytes = compute_file_sha256_and_size(dest)
        if dest_sha == sha256 and dest_bytes == byte_len:
            reuse_id = prev_entry[0] if prev_entry else derive_asset_id(sha256, rel_path, existing_ids)
            return LockedAssetRecord(
                asset_id=reuse_id, zone=target_zone, rel_path=rel_path, sha256=sha256,
                bytes=byte_len, ingested_at=ts, source_origin=source_origin, dry_run=dry_run,
            )
        raise AssetCollisionError(f"Immutable asset target already exists: {rel_path}")
    if prev_entry is not None and prev_entry[1] != sha256:
        raise AssetCollisionError(f"Immutable asset target already exists: {rel_path}")

    asset_id = prev_entry[0] if prev_entry else derive_asset_id(sha256, rel_path, existing_ids)
    manifest_record = LockedAssetRecord(
        asset_id=asset_id, zone=target_zone, rel_path=entry_rel, sha256=sha256,
        bytes=byte_len, ingested_at=ts, source_origin=source_origin, dry_run=dry_run,
    )
    record = LockedAssetRecord(
        asset_id=asset_id, zone=target_zone, rel_path=rel_path, sha256=sha256,
        bytes=byte_len, ingested_at=ts, source_origin=source_origin, dry_run=dry_run,
    )
    if dry_run:
        return record
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Assets vault manifest.yaml not found: {manifest_path}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    if _is_inside_intake(src, root):
        shutil.move(str(src), str(dest))
    else:
        shutil.copy2(str(src), str(dest))
    post_sha, post_bytes = compute_file_sha256_and_size(dest)
    if post_sha != sha256 or post_bytes != byte_len:
        raise RuntimeError(f"Post-lock integrity verification failed for {rel_path}")
    if prev_entry is None:
        _append_manifest_entry(manifest_path, manifest_record)
    return record


def link_palace_doc_id(manifest_path: Path, asset_id: str, doc_key: str) -> bool:
    """Attach a cataloged Palace `doc_key` to an existing entry's `palace_doc_ids`."""
    lines = manifest_path.read_text(encoding="utf-8").replace("\r\n", "\n").splitlines()
    escaped_doc = f'      - "{_yaml_escape(doc_key)}"'
    in_target = False
    for idx, line in enumerate(lines):
        m = ASSET_ID_LINE_RE.match(line)
        if m:
            if in_target:
                break
            in_target = m.group(1) == asset_id
            continue
        if not in_target:
            continue
        if line.strip() == "palace_doc_ids: []":
            lines[idx:idx + 1] = ["    palace_doc_ids:", escaped_doc]
            manifest_path.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
            return True
        if line.strip() == "palace_doc_ids:":
            end = idx + 1
            while end < len(lines) and lines[end].startswith("      - "):
                if lines[end].strip() in {f'- "{_yaml_escape(doc_key)}"', f"- {doc_key}"}:
                    return True
                end += 1
            lines.insert(end, escaped_doc)
            manifest_path.write_bytes(("\n".join(lines) + "\n").encode("utf-8"))
            return True
    return False
