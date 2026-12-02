# `@pcos/anchor-ast`

- **Pkg Layer**: Pkg Layer 2（仅依赖 `@pcos/contracts`）
- **Canonical Scope**: `ast`
- **职责**: 为携带 `code_anchors` 字段的代码记忆卡片提供按需词法掩码、符号提取、AST 指纹防漂移校验与 Git 变更溯源；按语言拆分为独立小文件（C/C++、TS/JS、Python、Rust 等），非代码记忆零开销跳过。
- **EvoKernel 处置**: 拆解迁移复用 `src/core/memory/{lexical-mask.ts, symbol-extractor.ts, freshness-verifier.ts, git-utils.ts}`（严格遵守 ≤600 物理行/文件硬上限、软目标 ≤400 行）。
