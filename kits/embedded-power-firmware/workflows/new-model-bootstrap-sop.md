---
id: kit-epf-wf-model-bootstrap
type: skill
title: New Firmware Model Bootstrap SOP (Ring 3)
status: active
updated: 2026-12-04
summary: Five-step deterministic onboarding pipeline for new embedded firmware repositories.
tags:
  - embedded-firmware
  - bootstrap
  - ring-3
  - workflow
visibility: public
editable: human-owned
policy_level: default-preference
---

# New Firmware Model Bootstrap SOP (Ring 3)

Run this five-step pipeline when onboarding a new hardware model or firmware repository:

1. **Bind Kit & Packs**: Enable `embedded-power-firmware` in `palace.yaml` and verify any required read-only Ring 2 engineering pack mount.
2. **Instantiate Workspace Profile**: Run `pcos bootstrap` to generate `.agents/PROFILE.md` and record target word-width, compiler flags, and non-edit vendor HAL paths.
3. **Verify Physical Mirror**: Sync kit rules to `.agents/kits/embedded-power-firmware/` as physical copies and validate zero drift with `--check`.
4. **Register Project State**: Initialize `70-Projects/<slug>/PROJECT_STATE.md` as the single live handoff anchor (max 120 lines).
5. **Audit Cross-Model Isolation**: Confirm no hardcoded thresholds, pinmaps, or customer identifiers leak back into Ring 0 or Ring 1 assets.
