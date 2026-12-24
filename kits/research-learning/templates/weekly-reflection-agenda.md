---
id: kit-rl-tpl-weekly-reflection-agenda
type: template
title: Weekly Reflection and Cross-Ring Weaving Agenda Template
status: active
updated: 2026-12-24
summary: Agenda template for weekly reflection briefs, cross-ring weaving, grounding gaps, drift, and decay decisions.
tags:
  - research
  - reflection
  - weaving
  - template
visibility: public
editable: human-owned
policy_level: default-preference
---

# Weekly Reflection Agenda: {{review_period}}

## 1. Scope & Health Snapshot

- **Review Period**: {{start_date}} to {{end_date}}
- **Target Mount(s)**: {{target_mounts}}
- **Brief Token Budget**: {{brief_tokens}} / 1,500 tokens

| Metric | Count | Delta vs. Prior Cycle | Notes |
| :--- | :--- | :--- | :--- |
| Unwoven Ring 3 clusters | ... | ... | ... |
| Ring 2 ungrounded cards | ... | ... | ... |
| Drifted anchors | ... | ... | ... |
| High-overlap supersede candidates | ... | ... | ... |
| Zero-hit queries / zero-drill cards | ... | ... | ... |
| Dormant decay candidates | ... | ... | ... |

## 2. Unwoven Ring-3 Clusters → Ring-2 Synthesis Plan

| Cluster Theme | Source Ring 3 Cards (`doc_key`) | Shared Mechanism Verified? | Proposed Action (Create / Update / Link) | Target Ring 2 Card |
| :--- | :--- | :--- | :--- | :--- |
| ... | ... | Yes / Pending L2 | ... | ... |

## 3. Ring-2 Grounding Coverage Gaps

| Ring 2 Card (`doc_key`) | Current Bucket (cases / `asset_refs` / `code_anchors` / ungrounded) | Gap Diagnosis | Next Evidence or Revision Action |
| :--- | :--- | :--- | :--- |
| ... | ungrounded | ... | ... |

## 4. Drift, Overlap & Supersede Decisions

| Candidate (`doc_key`) | Issue Type (Drift / Conflict / High Overlap) | Paired Card or Anchor | Proposed Resolution (Keep / Update / Supersede) | Expected SHA-256 Checked? |
| :--- | :--- | :--- | :--- | :--- |
| ... | ... | ... | ... | Yes / Pending |

## 5. Recall Blindspots & Decay Actions

| Signal Type (Zero-Hit / High-Exposure Zero-Drill / Dormant) | Query or Card (`doc_key`) | Root Hypothesis | Action (Add Card / Retitle Summary / Mark Recall-Only / Archive) | Owner Decision |
| :--- | :--- | :--- | :--- | :--- |
| ... | ... | ... | ... | Pending / Approved / Deferred |

### Confirmation Checklist

- [ ] Approved weaving and supersede operations previewed via `pcos_propose` ("auto_confirm" false)
- [ ] All updates include `expected_sha256` optimistic lock guards
- [ ] Final batch committed only after explicit human confirmation
