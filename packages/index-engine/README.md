# `@pcos/index-engine`

- **Pkg Layer**: Pkg Layer 2（依赖 `@pcos/contracts`、`@pcos/palace-fs`）
- **Canonical Scope**: `index`
- **职责**: 独占管理 100% 可从 Markdown 无损重建的 `.pcos/palace.db`；零独立后台常驻守护进程，支持 `<5ms` 惰性 `mtime/size` 预检 + SHA-256 确认 + 原子单文件增量 UPSERT/DELETE（会话内可选轻量 `fs.watch`，H11-A）、双 FTS5（`unicode61` + `trigram`）、`<3` 字符 CJK 加权回退、双语词典与关系边（`links`/`caused_by`/`supersedes`）查询；Phase 3 支持个人非密级 `gdrive://` `fullText` 二级联邦搜索（H3-A）。
- **EvoKernel 处置**: 融合升级 EvoKernel `lexicon.ts`（707L）与 `legacy-kb` 双 FTS5 策略，彻底废弃全量重读的 `syncFromDisk()`。
