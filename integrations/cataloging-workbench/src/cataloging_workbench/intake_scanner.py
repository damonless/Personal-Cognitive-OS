"""Intake directory scanner filtering installers, temp locks, and cache artifacts."""

import os
import re
from pathlib import Path

from .models import IntakeItem, IntakeScanReport, SkippedItem

SKIP_DIRS = frozenset({
    "__pycache__", ".venv", "venv", "node_modules", ".git",
    ".pytest_cache", ".mypy_cache", ".ruff_cache", ".pcos", ".obsidian",
})

SKIP_SYSTEM_FILES = frozenset({"thumbs.db", "desktop.ini", ".ds_store"})
SKIP_CACHE_EXTS = frozenset({".pyc", ".pyo"})
TEMP_LOCK_EXTS = frozenset({".swp", ".tmp", ".part", ".crdownload"})
INSTALLER_EXTS = frozenset({".exe", ".msi", ".msix", ".dmg", ".pkg", ".deb", ".rpm", ".appimage", ".iso"})
ARCHIVE_EXTS = frozenset({".zip", ".7z", ".rar"})
INSTALLER_NAME_RE = re.compile(
    r"(?:^|[^a-z0-9])(installer|setup|sdk|toolchain|compiler|ide)(?:[^a-z0-9]|$)"
)


def classify_skip_reason(filename: str) -> str | None:
    """Return skip reason if filename is a lock, cache, or installer artifact."""
    lower = filename.lower()
    if lower in SKIP_SYSTEM_FILES:
        return "system_artifact"
    if lower.startswith("~$") or lower.startswith(".~lock."):
        return "temp_lock"
    ext = Path(lower).suffix
    if ext in SKIP_CACHE_EXTS:
        return "python_cache"
    if ext in TEMP_LOCK_EXTS:
        return "temp_lock"
    if ext in INSTALLER_EXTS:
        return "installer_binary"
    is_archive = ext in ARCHIVE_EXTS or lower.endswith(".tar.gz")
    if is_archive and INSTALLER_NAME_RE.search(lower):
        return "installer_archive"
    return None


def scan_intake(assets_root: Path, intake_zone: str = "00-Intake") -> IntakeScanReport:
    """Scan `${ASSETS_ROOT}/00-Intake/` and partition accepted vs skipped files."""
    intake_dir = Path(assets_root) / intake_zone
    if not intake_dir.is_dir():
        raise FileNotFoundError(f"Intake directory not found: {intake_dir}")

    accepted: list[IntakeItem] = []
    skipped: list[SkippedItem] = []

    for root, dirs, files in os.walk(intake_dir):
        kept_dirs: list[str] = []
        for d in sorted(dirs):
            d_path = Path(root) / d
            if d.lower() in SKIP_DIRS:
                rel = d_path.relative_to(intake_dir).as_posix()
                skipped.append(SkippedItem(path=d_path, rel_path=rel, reason="cache_or_system_dir"))
            else:
                kept_dirs.append(d)
        dirs[:] = kept_dirs

        for name in sorted(files):
            f_path = Path(root) / name
            rel = f_path.relative_to(intake_dir).as_posix()
            reason = classify_skip_reason(name)
            if reason is not None:
                skipped.append(SkippedItem(path=f_path, rel_path=rel, reason=reason))
                continue
            ext = f_path.suffix.lower()
            accepted.append(IntakeItem(path=f_path, rel_path=rel, size_bytes=f_path.stat().st_size, ext=ext))

    accepted.sort(key=lambda item: item.rel_path)
    skipped.sort(key=lambda item: item.rel_path)
    return IntakeScanReport(accepted=tuple(accepted), skipped=tuple(skipped))
