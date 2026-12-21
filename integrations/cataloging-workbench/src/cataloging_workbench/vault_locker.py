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


def _resolve_subvault_prefix(assets_root: Path, mount_id: str, palace_root: Path | None) -> str:
    clean_mount = (mount_id or "ring0").strip()
    if clean_mount == "ring0":
        return "00-Personal/" if (assets_root / "00-Personal").is_dir() else ""
    if palace_root is not None:
        palace_yaml = palace_root / "palace.yaml"
        if palace_yaml.is_file():
            txt = palace_yaml.read_text(encoding="utf-8", errors="replace")
            pat = re.compile(
                rf"-\s+id:\s*{re.escape(clean_mount)}\b[\s\S]{{0,500}}?\brel_path:\s*\"?([^\s\"#]+)\"?",
            )
            match = pat.search(txt)
            if match:
                rel = match.group(1).replace("\\", "/").strip("/")
                if rel and ((assets_root / rel).is_dir() or (assets_root / "20-Packs").is_dir()):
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
