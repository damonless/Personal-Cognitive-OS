---
id: kit-epf-wf-customer-lookup
type: skill
title: Customer Release Lookup Workflow
status: active
updated: 2026-12-04
summary: Read-only lookup workflow for customer customization cards, release notes, and linked cold assets.
tags:
  - embedded-firmware
  - customer-release
  - workflow
visibility: public
editable: human-owned
policy_level: default-preference
---

# Customer Release Lookup Workflow

## 1. Primary Lookup via `pcos_run`

- Invoke `pcos_run` with tool ID `embedded-power-firmware/kb_lookup_customer` and `customer_or_branch` set to the customer name, alias, or firmware branch.
- The tool queries indexed Ring 2 customer-release cards read-only (or a specified pack directory) and returns branch, firmware version, modification summary, and deduplicated asset URIs.

## 2. Drill-Down & Asset Resolution

- Use `pcos_inspect` with the returned `doc_key` to read additional sections or resolve `asset_refs` into local cold-asset paths.
- Use `pcos_search` when searching across general fault codes, schematics, or domain reference notes beyond customer release cards.

## 3. Read-Only Guarantee

- Never modify mounted Ring 2 employer pack files during lookup or inspection.
