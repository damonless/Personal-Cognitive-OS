---
id: kit-se-rule-agent-native-commit
type: rule
title: Agent-Native Commit Protocol
status: active
updated: 2026-12-03
summary: Enforce English Tier 1/2 commits, canonical scopes, structured trailers, and Windows LF hook hygiene.
tags:
  - software-engineering
  - commit-protocol
  - governance
visibility: public
editable: human-owned
policy_level: default-preference
---

# Agent-Native Commit Protocol

## 1. Header Contract

- Write concise technical English in imperative mood, lowercase subject, no trailing period, and max 72 characters.
- Format: `<type>(<scope>)[!]: <subject>`.
- Never add attribution noise trailers such as AI model or co-author attribution lines.
- Never bypass commit hooks; on Windows PowerShell, pass commit messages via a temporary message file (`git commit -F <msg-file>`).

## 2. Tier Classification

| Tier | Types | Required Trailers |
| :--- | :--- | :--- |
| **Tier 1 (Routine)** | `fix`, `docs`, `test`, `chore`, `build`, `ci`, `revert` | `Why:`, `Verify:` |
| **Tier 2 (Architectural)** | `feat`, `refactor`, `perf`, any `!` breaking change, or `multi` scope | `Why:`, `Verify:`, and >= 1 `[kebab-key]` trailer (`Decision:`, `Rejected:`, `Invariant:`, `Supersedes:`) |

## 3. Body & Trailer Hygiene

- Start the body after one blank line with `Why: <motivation or root cause>`. Do not narrate line-by-line diffs.
- Add `Scopes: <scope1>, <scope2>` whenever the commit uses `multi` scope.
- Keep `.githooks/*` strictly LF-terminated so Git hooks execute deterministically across Windows and POSIX.
