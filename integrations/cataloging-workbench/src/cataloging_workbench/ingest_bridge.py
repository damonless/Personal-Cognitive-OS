"""Subprocess bridge invoking `pcos ingest` and formatting the 4-line catalog receipt."""

import json
import os
from pathlib import Path
import shutil
import subprocess
from typing import Any

from .models import IngestReceipt


def resolve_pcos_command(pcos_cmd: str | None = None) -> list[str]:
    """Resolve `pcos` CLI command vector without hardcoding user-specific paths."""
    candidate = pcos_cmd or os.environ.get("PCOS_CLI_BIN")
    if candidate:
        trimmed = candidate.strip()
        return ["node", trimmed] if trimmed.endswith((".js", ".mjs")) else [trimmed]
    on_path = shutil.which("pcos")
    if on_path:
        return [on_path]
    for parent in Path(__file__).resolve().parents:
        dist_bin = parent / "packages" / "cli" / "dist" / "bin.js"
        if dist_bin.is_file():
            return ["node", str(dist_bin)]
    raise FileNotFoundError("PCOS CLI binary not found (set PCOS_CLI_BIN or build packages/cli).")


def format_4line_receipt(data: dict[str, Any]) -> tuple[str, ...]:
    """Format the 4-line Librarian catalog receipt from `pcos ingest --json` data."""
    card = data.get("catalog_card")
    if not isinstance(card, dict):
        return (f"status={data.get('status', 'unknown')} {data.get('doc_key') or ''}".strip(),)
    return (
        f"1. Path: {card.get('target_rel_path', '')}",
        f"2. Type & Tags: {card.get('type_and_tags', '')}",
        f"3. Summary: {card.get('summary', '')}",
        f"4. Links & Dedup: {card.get('links_and_dedup', '')}",
    )


def run_pcos_ingest(
    draft_path: Path,
    palace_root: Path,
    doc_id: str,
    asset_uri: str,
    doc_type: str | None = None,
    visibility: str | None = None,
    auto: bool = False,
    pcos_cmd: str | None = None,
    mount_id: str | None = None,
) -> IngestReceipt:
    """Execute `pcos ingest` subprocess in UTF-8 JSON mode and return structured receipt."""
    cmd = [
        *resolve_pcos_command(pcos_cmd), "ingest", str(draft_path),
        "--palace", str(palace_root), "--id", doc_id, "--asset-ref", asset_uri,
        *(["--mount", mount_id] if mount_id else []),
        *(["--type", doc_type] if doc_type else []),
        *(["--visibility", visibility] if visibility else []),
        *(["--auto"] if auto else []), "--json",
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", check=False)
    stdout, stderr = (proc.stdout or "").strip(), (proc.stderr or "").strip()
    try:
        envelope = json.loads(stdout) if stdout else {}
    except json.JSONDecodeError as exc:
        return IngestReceipt(
            ok=False, status="error", doc_key=None, exit_code=proc.returncode,
            lines=(), raw={}, error_message=f"Invalid JSON from pcos ingest ({exc}): {stderr or stdout}",
        )
    data = envelope.get("data") if isinstance(envelope.get("data"), dict) else {}
    err_obj = envelope.get("error") if isinstance(envelope.get("error"), dict) else {}
    ok = bool(envelope.get("ok")) and proc.returncode == 0
    return IngestReceipt(
        ok=ok,
        status=str(data.get("status") or ("error" if not ok else "applied")),
        doc_key=str(data["doc_key"]) if data.get("doc_key") else None,
        exit_code=proc.returncode,
        lines=format_4line_receipt(data),
        raw=envelope,
        error_message=str(err_obj.get("message") or stderr) if not ok else None,
    )
