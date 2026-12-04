---
id: kit-epf-tpl-schema-adapter
type: template
title: Embedded Knowledge Read-Time Schema Adapter Preset
status: active
updated: 2026-12-04
summary: Employer-agnostic read-time schema adapter preset for zero-rewrite Ring 2 embedded engineering packs.
tags:
  - embedded-firmware
  - schema-adapter
  - ring-2
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Embedded Knowledge Read-Time Schema Adapter Preset

Use this declarative adapter inside `palace.yaml` to mount external embedded-power engineering knowledge packs read-only (`mode: ro`) with zero source-file rewrites.

## 1. Field Mapping Summary

| External Field | Projected PCOS Field | Notes |
| :--- | :--- | :--- |
| id | id | Preserved verbatim when valid slug |
| type | type / ext | Mapped via value maps; raw type preserved in extension namespace |
| editable | editable | Maps auto-generated to generated; defaults to human-owned |
| status | status | Preserves existing status; falls back to active |
| synced / report date | updated | Falls back to file modification timestamp |
| source URI | asset_refs | Projected to local asset root or enterprise URI |
| domain metadata | ext namespace | Stores product, customer, branch, fw version, aliases, author |

## 2. Reference YAML Fragment

```yaml
schema_adapters:
  embedded-power-v1:
    id_field: id
    type_field: type
    type_default: domain
    preserve_raw_type_in_ext: true
    title_fallback: h1_or_filename
    status_field: status
    status_default: active
    updated_fields: [synced_at, report_date]
    updated_fallback: file_mtime
    summary_fallback: first_paragraph_120
    tags_field: tags
    supersedes_field: supersedes
    editable_field: editable
    editable_default: human-owned
    asset_ref_fields: [source_uri]
    value_maps:
      - "editable:auto-generated=generated"
      - "type:vault-home=atlas"
      - "type:dashboard=moc"
      - "type:spec-summary=reference"
      - "type:field-case=memory"
    ext_namespace: ext.embedded_power
    ext_fields: [product, source_type, source_uri, fw_version, customer, branch, aliases, report_date, author, synced_at]
```
