"""Command-line interface (`pcos-catalog`) for scan, extract, and catalog flows."""

import argparse
from dataclasses import asdict
import json
import os
from pathlib import Path
import sys
import tempfile
from typing import Any, Sequence

from .card_builder import build_draft_card
from .extractors import extract_document
from .ingest_bridge import run_pcos_ingest
from .intake_scanner import scan_intake
from .models import LOCKABLE_ZONES, CatalogOutcome
from .stage_probe import stage_raw_file
from .vault_locker import link_palace_doc_id, lock_asset


def _json_default(obj: Any) -> Any:
    return str(obj) if isinstance(obj, Path) else obj


def _write_or_temp_draft(markdown: str, draft_out: Path | None) -> tuple[Path, bool]:
    if draft_out is not None:
        draft_out.parent.mkdir(parents=True, exist_ok=True)
        draft_out.write_bytes(markdown.encode("utf-8"))
        return draft_out, False
    fd, tmp_name = tempfile.mkstemp(prefix="pcos-draft-", suffix=".md")
    os.close(fd)
    tmp_path = Path(tmp_name)
    tmp_path.write_bytes(markdown.encode("utf-8"))
    return tmp_path, True


def catalog_single_file(
    source_path: Path, assets_root: Path, palace_root: Path, *,
    mount_id: str = "ring0",
    zone: str | None = None, doc_type: str | None = None, visibility: str = "personal",
    tags: tuple[str, ...] = (), draft_out: Path | None = None, pcos_cmd: str | None = None,
    dry_run: bool = False, auto: bool = False,
) -> CatalogOutcome:
    """Run end-to-end extract -> lock -> draft card -> pcos ingest pipeline."""
    extraction = extract_document(source_path)
    asset = lock_asset(
        source_path, assets_root, zone=zone, suggested_zone=extraction.suggested_zone,
        dry_run=dry_run, mount_id=mount_id, palace_root=palace_root,
    )
    card = build_draft_card(extraction, asset, doc_type=doc_type, visibility=visibility, tags=tags)
    if dry_run:
        return CatalogOutcome(asset=asset, extraction=extraction, card=card, ingest=None, draft_path=draft_out)

    draft_path, is_temp = _write_or_temp_draft(card.markdown, draft_out)
    try:
        receipt = run_pcos_ingest(
            draft_path=draft_path, palace_root=palace_root, doc_id=card.doc_id, asset_uri=card.asset_uri,
            doc_type=card.doc_type, visibility=visibility, auto=auto, pcos_cmd=pcos_cmd, mount_id=mount_id,
        )
    finally:
        if is_temp and draft_path.exists():
            draft_path.unlink()

    if auto and receipt.ok and receipt.doc_key:
        link_palace_doc_id(assets_root / "manifest.yaml", asset.asset_id, receipt.doc_key)
    return CatalogOutcome(asset=asset, extraction=extraction, card=card, ingest=receipt, draft_path=None if is_temp else draft_path)


def _handle_scan(args: argparse.Namespace) -> int:
    assets_root = Path(args.assets or os.environ.get("ASSETS_ROOT", ""))
    report = scan_intake(assets_root)
    if args.json:
        print(json.dumps({"ok": True, "accepted": [asdict(i) for i in report.accepted], "skipped": [asdict(s) for s in report.skipped]}, default=_json_default))
    else:
        print(f"[scan] accepted={len(report.accepted)} skipped={len(report.skipped)}")
        for item in report.accepted:
            print(f"  + {item.rel_path} ({item.size_bytes} bytes)")
    return 0


def _handle_extract(args: argparse.Namespace) -> int:
    res = extract_document(Path(args.file))
    if args.out:
        out_path = Path(args.out)
        out_path.parent.mkdir(parents=True, exist_ok=True)
        out_path.write_bytes(res.markdown.encode("utf-8"))
    if args.json:
        print(json.dumps({"ok": True, "extraction": asdict(res)}, default=_json_default))
    else:
        print(f"[extract] tier={res.extraction_tier} confidence={res.confidence:.2f} l2={res.needs_l2_multimodal} zone={res.suggested_zone}")
        if res.l2_reason:
            print(f"  [L2] {res.l2_reason}")
        print(res.markdown[:1000])
    return 0


def _handle_catalog(args: argparse.Namespace) -> int:
    assets_root = Path(args.assets or os.environ.get("ASSETS_ROOT", ""))
    palace_root = Path(args.palace or os.environ.get("PALACE_ROOT", ""))
    tags = tuple(t.strip() for t in (args.tags or "").split(",") if t.strip())
    targets = [i.path for i in scan_intake(assets_root).accepted] if args.all_intake else [Path(args.file)]
    outcomes = [
        catalog_single_file(
            t, assets_root, palace_root, mount_id=args.mount, zone=args.zone, doc_type=args.doc_type,
            visibility=args.visibility, tags=tags, draft_out=Path(args.draft_out) if args.draft_out else None,
            pcos_cmd=args.pcos_cmd, dry_run=args.dry_run, auto=args.auto,
        )
        for t in targets
    ]
    all_ok = all(o.ingest is None or o.ingest.ok for o in outcomes)
    if args.json:
        payload = {"ok": all_ok, "dry_run": args.dry_run, "outcomes": [asdict(o) for o in outcomes]}
        print(json.dumps(payload, default=_json_default))
    else:
        for o in outcomes:
            tag = "DRY-RUN" if o.asset.dry_run else (o.ingest.status if o.ingest else "OK")
            print(f"[catalog] {tag} asset_id={o.asset.asset_id} rel={o.asset.rel_path}")
            if o.ingest:
                for ln in o.ingest.lines:
                    print(f"  {ln}")
    return 0 if all_ok else 1


def _handle_stage(args: argparse.Namespace) -> int:
    result = stage_raw_file(
        Path(args.file), Path(args.assets), Path(args.palace),
        mount_id=args.mount, zone=args.zone, visibility=args.visibility, dry_run=args.dry_run,
    )
    if args.json:
        print(json.dumps(result, ensure_ascii=False, default=_json_default))
    else:
        print(f"[stage] asset_id={result['asset_id']} facts={result['fact_count']} peers={len(result['peer_cards'])}")
        print(f"  ir={result['ir_path']}")
        print(f"  ledger={result['ledger_path']}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pcos-catalog", description="PCOS heterogeneous cataloging workbench")
    sub = parser.add_subparsers(dest="command", required=True)

    p_scan = sub.add_parser("scan", help="Scan 00-Intake/ and filter installers/caches")
    p_scan.add_argument("--assets", help="Assets vault root directory")
    p_scan.add_argument("--json", action="store_true")

    p_ext = sub.add_parser("extract", help="Run L1 extraction and L2 escalation check")
    p_ext.add_argument("file", help="Input file path")
    p_ext.add_argument("--out", help="Write extracted Markdown to path")
    p_ext.add_argument("--json", action="store_true")

    p_cat = sub.add_parser("catalog", help="Extract, lock asset, generate Core 6 card, and ingest")
    p_cat.add_argument("file", nargs="?", help="Input file inside 00-Intake/")
    p_cat.add_argument("--all-intake", action="store_true", help="Catalog all accepted files in 00-Intake/")
    p_cat.add_argument("--assets", required=True, help="Assets vault root")
    p_cat.add_argument("--palace", required=True, help="Palace vault root")
    p_cat.add_argument("--mount", default="ring0", help="Target mount id for symmetric sub-vault locking")
    p_cat.add_argument("--zone", choices=LOCKABLE_ZONES)
    p_cat.add_argument("--type", dest="doc_type")
    p_cat.add_argument("--visibility", default="personal", choices=("personal", "employer", "public"))
    p_cat.add_argument("--tags", default="")
    p_cat.add_argument("--draft-out", help="Persist draft Markdown card to path")
    p_cat.add_argument("--pcos-cmd", help="Override pcos CLI executable")
    p_cat.add_argument("--dry-run", action="store_true")
    p_cat.add_argument("--auto", action="store_true")
    p_cat.add_argument("--json", action="store_true")

    p_stg = sub.add_parser("stage", help="Lock/copy raw source, emit lossless IR + Fact Ledger, and probe peers")
    p_stg.add_argument("file", help="Input raw file path")
    p_stg.add_argument("--assets", required=True, help="Assets vault root")
    p_stg.add_argument("--palace", required=True, help="Palace vault root")
    p_stg.add_argument("--mount", default="ring0", help="Target mount id (e.g. ring0 or pack id)")
    p_stg.add_argument("--zone", choices=LOCKABLE_ZONES)
    p_stg.add_argument("--visibility", default="personal", choices=("personal", "employer", "public"))
    p_stg.add_argument("--dry-run", action="store_true")
    p_stg.add_argument("--json", action="store_true")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if args.command == "scan":
        return _handle_scan(args)
    if args.command == "extract":
        return _handle_extract(args)
    if args.command == "stage":
        return _handle_stage(args)
    if args.command == "catalog":
        if not args.all_intake and not args.file:
            parser.error("catalog requires <file> or --all-intake")
        return _handle_catalog(args)
    return 2


if __name__ == "__main__":
    sys.exit(main())
