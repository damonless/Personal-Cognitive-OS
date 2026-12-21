"""Deterministic Fact Ledger extractor conforming to PCOS FactLedgerCheck schema."""

import re
from typing import Any

_UNIT_PATTERN = r"(?:kVA|VA|kWh|Wh|kW|mW|W|kV|mV|V|mA|A|kHz|MHz|Hz|ms|us|μs|s|min|%|℃|°C|Ω|ohm)"
_THRESHOLD_RE = re.compile(
    rf"(?P<cmp><=|>=|!=|==|<|>)\s*(?P<val>[+-]?\d+(?:\.\d+)?)\s*(?P<unit>{_UNIT_PATTERN})(?![A-Za-z0-9])"
)
_HEX_REG_RE = re.compile(r"\b0x[0-9A-Fa-f]{2,8}\b")
_MAX_ITEMS = 64


def _normalize_comparators(text: str) -> str:
    return (
        text.replace("≤", "<=").replace("≥", ">=").replace("≠", "!=")
        .replace("＞", ">").replace("＜", "<").replace("＝", "=")
    )


def _compact_token(line: str, span_start: int, span_end: int) -> str:
    raw = line[max(0, span_start - 20):min(len(line), span_end + 12)]
    cleaned = re.sub(r"[|`*]", " ", raw).replace("<br>", " ")
    cleaned = " ".join(cleaned.split()).strip()
    return (cleaned or line[span_start:span_end])[:120]


def extract_fact_ledger(ir_markdown: str, asset_id: str) -> dict[str, Any]:
    """Extract deterministic thresholds, comparators, units, and hex registers from Canonical IR."""
    normalized = _normalize_comparators(ir_markdown)
    prioritized: list[tuple[int, dict[str, Any]]] = []
    seen_keys: set[tuple[str | None, str, str | None]] = set()

    for line in normalized.splitlines():
        is_red = "[REV_RED]" in line
        priority = 0 if is_red else 1
        for m in _THRESHOLD_RE.finditer(line):
            cmp_op = m.group("cmp")
            val = m.group("val").lstrip("+")
            unit = m.group("unit")
            key = (cmp_op, val, unit)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            item: dict[str, Any] = {
                "token": _compact_token(line, m.start(), m.end()),
                "comparator": cmp_op,
                "value": val,
                "unit": unit,
                "required": True,
            }
            prioritized.append((priority, item))
        for m in _HEX_REG_RE.finditer(line):
            val = m.group(0)
            key = (None, val.lower(), None)
            if key in seen_keys:
                continue
            seen_keys.add(key)
            item = {
                "token": _compact_token(line, m.start(), m.end()),
                "value": val,
                "required": True,
            }
            prioritized.append((priority, item))

    prioritized.sort(key=lambda pair: pair[0])
    items = [item for _, item in prioritized[:_MAX_ITEMS]]
    return {
        "asset_id": asset_id,
        "items": items,
    }
