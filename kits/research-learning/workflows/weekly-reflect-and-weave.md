---
id: workflow-weekly-reflect-and-weave
type: tool
title: Weekly Reflect-and-Weave Flywheel Workflow
status: active
updated: 2026-12-24
summary: Run a zero-API weekly reflection brief to weave Ring 3 clusters into Ring 2, audit grounding, and resolve drift.
tags:
  - research
  - reflection
  - weaving
  - curation
  - workflow
visibility: public
editable: human-owned
---

# Weekly Reflect-and-Weave Flywheel Workflow

Run a periodic right-brain reflection cycle inside the host session with zero background LLM API calls. Consume a compact reflection brief to turn accumulated empirical memories into durable domain knowledge, expose grounding gaps, and resolve drift.

## 5-Step Protocol

1. **Fetch the read-only reflection brief**
   - Call `pcos_curate` with action "reflect_brief" and an optional "target_mount" scope filter.
   - Keep the returned brief under 1,500 tokens so triage fits comfortably in a single session turn.
   - Record the review window, active mounts, and headline counts for unwoven clusters, drift, overlap, and recall gaps.

2. **Triage unwoven Ring 3 empirical clusters**
   - Group related Ring 3 memories by recurring mechanism, fault signature, or design invariant.
   - Call `pcos_inspect` on L2 slices only where shared causality needs verification before synthesis.
   - Decide for each cluster whether to draft a new Ring 2 domain principle card, update an existing card, or add reciprocal wikilinks.

3. **Audit Ring 2 grounding coverage buckets**
   - Review distribution across the four grounding buckets: "cases", `asset_refs`, `code_anchors`, and "ungrounded".
   - Flag theory-only Ring 2 cards that stay in the "ungrounded" bucket across repeated cycles.
   - Assign concrete follow-ups: attach primary evidence, narrow overly broad claims, or queue cards for demotion or archival.

4. **Review drift, overlap, and recall blindspots**
   - Inspect drifted `code_anchors`, conflicting assertions, and high-overlap "supersede" candidates.
   - Examine telemetry recall blindspots: zero-hit queries and high-exposure cards with zero L2 drills.
   - Review dormant "recall_only" candidates surfaced by "decay_audit" without altering verified historical records automatically.

5. **Draft agenda preview and commit atomically**
   - Populate the `weekly-reflection-agenda` template and present a concise review summary to the human owner.
   - Never apply speculative merges, deletions, or principle promotions silently; wait for explicit confirmation.
   - Submit approved reciprocal weaves and "supersede" replacements via `pcos_propose` in preview mode first ("auto_confirm" false), passing `expected_sha256` on every update.
   - After confirmation, replay with "auto_confirm" true so writes land atomically and `.pcos/palace.db` refreshes once.

## Guardrails

- Keep this workflow strictly zero-API and read-only until Step 5 confirmation.
- Preserve strict separation between Ring 3 project-specific evidence and Ring 2 generalizable domain principles.
- Do not bypass optimistic locking or drop orthogonal clauses when refining existing guidance.
