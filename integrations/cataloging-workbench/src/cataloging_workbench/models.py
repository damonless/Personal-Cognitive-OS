"""Immutable data contracts and zone constants for the cataloging workbench."""

from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

ASSET_ZONES: tuple[str, ...] = (
    "00-Intake", "10-Documents", "20-Datasheets", "30-Hardware-CAD",
    "40-Deliverables-Releases", "50-Lab-Waveforms", "60-Media", "90-Archive",
)

LOCKABLE_ZONES: tuple[str, ...] = (
    "10-Documents", "20-Datasheets", "30-Hardware-CAD",
    "40-Deliverables-Releases", "50-Lab-Waveforms", "60-Media",
)


@dataclass(frozen=True)
class IntakeItem:
    path: Path
    rel_path: str
    size_bytes: int
    ext: str


@dataclass(frozen=True)
class SkippedItem:
    path: Path
    rel_path: str
    reason: str


@dataclass(frozen=True)
class IntakeScanReport:
    accepted: tuple[IntakeItem, ...]
    skipped: tuple[SkippedItem, ...]


@dataclass(frozen=True)
class ExtractionResult:
    source_path: Path
    title: str
    markdown: str
    extraction_tier: str
    confidence: float
    needs_l2_multimodal: bool
    l2_reason: str | None = None
    suggested_zone: str = "10-Documents"
    suggested_type: str = "reference"
    metadata: dict[str, Any] = field(default_factory=dict)


@dataclass(frozen=True)
class LockedAssetRecord:
    asset_id: str
    zone: str
    rel_path: str
    sha256: str
    bytes: int
    ingested_at: str
    source_origin: str
    palace_doc_ids: tuple[str, ...] = ()
    supersedes_asset_id: str | None = None
    dry_run: bool = False


@dataclass(frozen=True)
class DraftCard:
    doc_id: str
    title: str
    doc_type: str
    summary: str
    tags: tuple[str, ...]
    asset_uri: str
    markdown: str
    frontmatter: dict[str, Any]


@dataclass(frozen=True)
class IngestReceipt:
    ok: bool
    status: str
    doc_key: str | None
    exit_code: int
    lines: tuple[str, ...]
    raw: dict[str, Any]
    error_message: str | None = None


@dataclass(frozen=True)
class CatalogOutcome:
    asset: LockedAssetRecord
    extraction: ExtractionResult
    card: DraftCard
    ingest: IngestReceipt | None
    draft_path: Path | None = None
