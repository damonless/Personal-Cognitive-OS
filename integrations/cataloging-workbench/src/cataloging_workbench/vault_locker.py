"""Immutable asset vault locking and manifest.yaml synchronization."""

from datetime import datetime, timezone
import hashlib
from pathlib import Path
import re
import shutil

from .models import LOCKABLE_ZONES, LockedAssetRecord

ASSET_ID_LINE_RE = re.compile(r'^\s*-\s+asset_id:\s*"?(.*?)"?\s*$')
REL_PATH_LINE_RE = re.compile(r'^\s+rel_path:\s*"?(.*?)"?\s*$')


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


def _scan_manifest_identifiers(manifest_text: str) -> tuple[set[str], set[str]]:
    ids: set[str] = set()
    rel_paths: set[str] = set()
    for line in manifest_text.splitlines():
        m_id = ASSET_ID_LINE_RE.match(line)
        if m_id:
            ids.add(m_id.group(1))
        m_rel = REL_PATH_LINE_RE.match(line)
        if m_rel:
            rel_paths.add(m_rel.group(1))
    return ids, rel_paths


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
) -> LockedAssetRecord:
    """Immutably lock an asset from intake into `${ASSETS_ROOT}/10~60` and manifest.yaml."""
    src = Path(source_path)
    root = Path(assets_root)
    if not src.is_file():
        raise FileNotFoundError(f"Source asset not found: {src}")
    target_zone = resolve_target_zone(zone, suggested_zone)
    rel_path = f"{target_zone}/{src.name}"
    dest = root / target_zone / src.name
    manifest_path = root / "manifest.yaml"

    existing_ids: set[str] = set()
    existing_rels: set[str] = set()
    if manifest_path.is_file():
        existing_ids, existing_rels = _scan_manifest_identifiers(manifest_path.read_text(encoding="utf-8"))
    if dest.exists() or rel_path in existing_rels:
        raise AssetCollisionError(f"Immutable asset target already exists: {rel_path}")

    sha256, byte_len = compute_file_sha256_and_size(src)
    asset_id = derive_asset_id(sha256, rel_path, existing_ids)
    ts = (now or datetime.now(timezone.utc)).isoformat(timespec="seconds").replace("+00:00", "Z")
    record = LockedAssetRecord(
        asset_id=asset_id, zone=target_zone, rel_path=rel_path, sha256=sha256,
        bytes=byte_len, ingested_at=ts, source_origin=source_origin, dry_run=dry_run,
    )
    if dry_run:
        return record
    if not manifest_path.is_file():
        raise FileNotFoundError(f"Assets vault manifest.yaml not found: {manifest_path}")
    dest.parent.mkdir(parents=True, exist_ok=True)
    shutil.move(str(src), str(dest))
    post_sha, post_bytes = compute_file_sha256_and_size(dest)
    if post_sha != sha256 or post_bytes != byte_len:
        raise RuntimeError(f"Post-move integrity verification failed for {rel_path}")
    _append_manifest_entry(manifest_path, record)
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
