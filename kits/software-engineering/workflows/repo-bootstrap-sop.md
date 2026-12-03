---
id: kit-se-wf-repo-bootstrap-sop
type: skill
title: Repository Bootstrap SOP (Ring 3)
status: active
updated: 2026-12-03
summary: Five-step deterministic onboarding pipeline for Ring 3 repositories via pcos bootstrap.
tags:
  - software-engineering
  - bootstrap
  - ring-3
  - workflow
visibility: public
editable: human-owned
policy_level: default-preference
---

# Repository Bootstrap SOP (Ring 3)

Run this five-step onboarding pipeline when integrating a new or existing repository into PCOS:

1. **Bind Ring 1 Kits**: Identify the project domain and select applicable Ring 1 kits (such as `software-engineering`) plus any read-only Ring 2 packs.
2. **Generate Workspace Profile**: Create `.agents/PROFILE.md` inside the repository to isolate repo-specific toolchain, hardware, or scope constraints without polluting Ring 1 kits.
3. **Physical Mirror Sync**: Copy selected kit rules into `.agents/kits/<kit-id>/` as physical files and verify zero drift via `--check`. Never use cross-root symlinks or junctions on Windows.
4. **Register Project Hub**: Create `70-Projects/<slug>/PROJECT_STATE.md` in the Ring 0 palace as the single live handoff anchor (max 120 lines).
5. **Activate Repo Guardrails**: Ensure LF-terminated `.githooks/commit-msg` and `.githooks/pre-push` plus cold-start `AGENTS.md` instructions are active.
