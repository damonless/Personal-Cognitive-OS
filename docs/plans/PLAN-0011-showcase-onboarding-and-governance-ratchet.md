---
id: pcos-plan-0011-showcase-onboarding-and-governance-ratchet
type: plan
title: PCOS 推进计划书 · PLAN-0011：零构建宣传门户、零摩擦多宿主接入、报错主动召回与工程棘轮演进
status: archived
updated: 2026-12-30
summary: 规划 v1.6.0 四波次演进：文档即测试与 1-2-3 缺陷棘轮、7 宿主一键 MCP 接入与脱敏自检、零守护报错主动召回及零构建宣传门户。
tags:
  - plan
  - showcase
  - onboarding
  - host-sync
  - governance
  - palacekernel
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0011：零构建宣传门户、零摩擦多宿主接入、报错主动召回与工程棘轮演进（Target: `v1.6.0`）

> **计划编号**：`PLAN-0011` · **文件命名**：`docs/plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md` · **目标版本**：`v1.6.0` · **状态**：`archived`（`v1.6.0` GA 正式发布，详见 [`RELEASE-v1.6.0.md`](../releases/RELEASE-v1.6.0.md)）
> **架构决策依据**：[`ADR-0003`](../adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) · **基线 Commit**：`02c6003`（post-`v1.5.0` / `PLAN-0010`）
> **立项时间**：`2026-12-30 00:55 +08:00` · **动工时间**：`2026-12-30 09:22 +08:00` · **完工时间**：`2026-12-30 22:05 +08:00`（`v1.6.0` 正式归档）

---

## 1. 背景与问题清单（Why）

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | 公开 Markdown 文档（`README*.md`、`ROADMAP.md`、`docs/**/*.md`）的相对死链、CLI/MCP 导出命令口径、根 `AGENTS.md` 行数上限及可选层边界声明缺少自动化回归断言；且 `.githooks/pre-push` 调用 `pre-push-guard.mjs` 未传 `--include-untracked`，未跟踪 `scratch/` 或临时文件存在漏检窗口。 | `tests/tooling/governance-scripts.test.mjs` 目前聚焦版本号与 18+4 密钥/PII 正则等价性，尚未建立“文档即测试（Executable Doc-as-Test）”套件；本地钩子与宿主 `PreToolUse` 缺少未跟踪脏文件与危险命令前置拦截。 | `P0` | `tests/tooling/`、`.githooks/pre-push`、`scripts/pack-npm-bundle.mjs`、`packages/host-sync` |
| `I-02` | 新用户首次在 Cursor、VS Code、Claude Code、Codex、Windsurf、Antigravity 或 Claude Desktop 配置 MCP 时，需手改静态 JSON 中的 `/absolute/path/to/my-palace`，在 Windows 反斜杠转义、空格路径与 `npx.cmd` 下极易配错失败。 | `@pcos/cli` 缺少平台感知的 `pcos mcp-config` 一键配置/CLI/原生 IDE 深链（`cursor://`、`vscode:mcp/install?`）生成命令。 | `P0` | `packages/cli`、`scripts/pack-npm-bundle.mjs`、`README*.md`、`docs/INSTALL.md` |
| `I-03` | 当宿主编码 Agent 未遵循前置检索规约直接运行编译/测试并遭遇报错时，宫殿内已有的实锤根因与避坑卡无法自动推送至上下文，呈现纯“拉模式”盲区。 | `@pcos/host-sync` `HookRuntime` 仅处理 `PreInvocation` 与 `Stop` 两类事件，尚未支持 `PostToolUseFailure` 零守护本地只读报错召回。 | `P1` | `packages/host-sync` |
| `I-04` | 用户提交 GitHub Issue 时缺少隐去本机隐私路径与挂载名的标准化环境诊断块；选装 `core` 核心层的用户在体检时缺乏档位上下文；且工程规范缺少同类缺陷转化为静态 CI 门禁的量化棘轮阈值。 | `$defs.LocalBinding`（`.pcos/local.yaml`）未记录本机选装档位 `install_profile`；`pcos doctor` 未提供复用 `@pcos/gatekeeper` 脱敏规则的 `--issue-report` 输出。 | `P1` | `schemas/palace-manifest.schema.json`、`packages/contracts`、`packages/palace-fs`、`packages/cli`、`docs/04-ENGINEERING-STANDARDS.md` |
| `I-05` | GitHub 外部访客仅能阅读纯文本 `README.md`，缺少兼具架构直观动效、三态无闪烁明暗主题、实时路径 7 宿主一键配置切换器与渐进折叠 CLI/FAQ 的零构建产品宣传门户。 | 仓库尚未建立与 `packages/*` 及 npm 单包物理隔离的 `docs/site/` 零构建静态展示页及路径隔离的 `.github/workflows/pages.yml` 工作流。 | `P1` | `docs/site/`、`.github/workflows/pages.yml`、`ROADMAP.md` |
| `I-06` | 运行 `pcos_run(tool_id="adr-backflow-check")` 对全仓扫描时，合法引用数字章节号（如 `#3.2`、`#5.4`、`#5.5`、`#1.1`、`#4`）的历史冻结 `ADR-0002` 误报 5 条 `missing_prd_anchor`。 | `kits/software-engineering/tools/adr-backflow-check.mjs:85-100` `extractAnchors` 仅匹配带 `§` 的 `§\d+(?:\.\d+)*`，漏提取 Markdown 标题行首纯数字章节号（`^(\d+(?:\.\d+)*)(?:\.\|\s\|$)`），与 `schemas/core-frontmatter.schema.json:152-157` `$defs.QualifiedRef` 禁止 `#` 后出现 `§` 的规则自相矛盾（`DEF-043`）。 | `P2` | `kits/software-engineering/tools/adr-backflow-check.mjs` |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量（零妥协）**：
  1. **11 包 5 层 29 边零依赖 DAG 保持 100% 不变**：`@pcos/host-sync` 依赖集保持 `{ contracts, palace-fs, telemetry }`（通过内置 `node:sqlite` `{ readOnly: true, timeout: 35 }` 直读 `.pcos/palace.db`，绝不新增 `host-sync -> index-engine` 边）；`@pcos/cli` 直接复用既有合法边 `@pcos/cli -> @pcos/gatekeeper` 完成诊断脱敏。
  2. **5 工具 Meta-MCP 冻结 & 600 行物理硬上限**：`pcos_search`、`pcos_inspect`、`pcos_run`、`pcos_propose`、`pcos_curate` 工具面零增减；所有新增 `.ts`/`.mjs` 与 `docs/site/**/*.js` 单文件严格 `<= 400` 行软目标、`<= 600` 行硬上限，禁建 `utils.*`/`helpers.*`/`common.*` 垃圾桶文件。
  3. **`Q10-A` 静态宣传站零入包隔离**：`docs/site/**` 零 npm 构建依赖、零 `.woff2` 二进制字体入库、零外部运行时 CDN，对 `palacekernel` `.tgz` 单包体积增量为 **`0 bytes`**。
  4. **公开仓 100% 脱敏净空**：所有文档、前端示例与测试夹具统一采用 `D:/palaces/my-palace`、`/opt/palaces/my-palace`、`dev@example.com` 等守卫安全占位符，零本机路径、零内网 IP、零雇主/私有词条。
- **Explicit Non-Goals（明确不做 — 永久红线）**：
  - **绝不劫持系统 `git` `PATH` 或注入全局二进制 Shim**，绝不自动强杀或重启用户 IDE 进程。
  - **绝不引入任何常驻后台守护进程（`H11`）**、中心化数据库（PG/Redis/对象存储）或外部 LLM/Embedding API Key。
  - **绝不用代码或数据库迁移脚本维护路线图文案**（公开路线图以根 `ROADMAP.md` 纯文本维护并由 `docs-claims.test.mjs` 静态校验）。

---

## 3. 分波次最小变更方案（Four Orthogonal Waves — What & How）

```mermaid
flowchart LR
    W1["Wave 1: 治理棘轮与命令防呆 (docs-claims.test + pre-push untracked + PreToolUse)"] --> W2["Wave 2: 零摩擦接入与脱敏诊断 (mcp-config + local.yaml profile + doctor --issue-report)"]
    W1 --> W3["Wave 3: 零守护报错主动召回 (PostToolUseFailure readOnly sqlite <=50ms)"]
    W2 --> W4["Wave 4: 零构建 GitHub Pages 宣传门户 (docs/site/ + pages.yml + README 联动)"]
    W3 --> W4
```

| 波次 / 项 | 目标文件清单 | 最小无破坏改动设计 | 关键风险与前置审查加固点 |
| :---: | :--- | :--- | :--- |
| **Wave 1A**<br>文档即测试与回流修复 | `tests/tooling/docs-claims.test.mjs`、`scripts/check-file-limits.mjs`、`kits/software-engineering/tools/adr-backflow-check.mjs` | 新增零依赖文档契约回归测试：① 扫描 `README*.md`、`ROADMAP.md`、`CONTRIBUTING.md`、`docs/**/*.md`、`kits/*/README.md`、`integrations/*/README.md` 相对链接与锚点零死链；② 断言根 `AGENTS.md <= 45` 物理行；③ 断言 `packages/cli` 注册子命令与 `docs/03-UX-INTERACTION.md` / `docs/INSTALL.md` 一致、5-Tool 名称一致；④ 对 `ROADMAP.md`、`ADR-*.md`、`PLAN-0011+`、`kits/**`、`palace-template/**` 执行严格 `validateCoreFrontmatter`（对已冻结历史 `PLAN-0001..0010` 在内存兼容映射 `completed\|closed -> archived` 且避开历史 `docs/02..06` 旧 `type`，零篡改冻结快照）；⑤ 校验 `ROADMAP.md` 活跃/实验项 `YYYY-MM-DD` 更新戳 `<= 14` 天未停滞及 Layer B/C 首屏边界声明；⑥ 顺手修复 `adr-backflow-check.mjs` `extractAnchors` 提取标题行首数字章节号并补 `--self-test` 用例（`DEF-043`，零修改冻结 `ADR-0002` 即令全仓回流检查 `ok: true`）；同步在 `check-file-limits.mjs` 纳入 `docs/site/**/*.js` 行数检查。 | 精确划定 Frontmatter 严格校验域，零误伤 `v1.0`–`v1.5` 冻结历史快照与设计文档，并彻底解除 Schema 与回流工具对 `#` 数字章节锚点的规则冲突。 |
| **Wave 1B**<br>脏文件与命令防呆 | `.githooks/pre-push`、`scripts/pack-npm-bundle.mjs`、`packages/host-sync/src/hook/{runner,command-guard}.ts` | ① `.githooks/pre-push` 升级为 `node scripts/pre-push-guard.mjs --include-untracked`；`pack-npm-bundle.mjs` 打包前校验工作树无残留 `scratch/` 或禁用运行态文件；② `HookEventName` 扩展支持 `PreToolUse` 及 `{ decision: 'block', reason }` 返回载荷，可选阻断含 `--no-verify` 绕过标志、含未跟踪脏文件时的无范围 `git add .`/`-A` 及未授权远端推送。 | 未启用 `PreToolUse` 的宿主配置保持 100% 原行为；`argv` 事件解析从二元三目升级为 4 事件枚举匹配。 |
| **Wave 2A**<br>多宿主一键接入 | `packages/cli/src/commands/mcp-config.ts`、`packages/cli/src/dispatcher.ts`、`scripts/pack-npm-bundle.mjs` | 新增 `pcos mcp-config --host <cursor\|vscode\|claude-code\|claude-desktop\|codex\|windsurf\|antigravity\|generic> --palace <dir> [--mode npx\|source] [--deeplink] [--json]`：① `npx` 模式区分 POSIX `npx` 与 Windows GUI 宿主 `cmd /c npx`；`source` 模式输出 `node` + `<repoRoot>/packages/mcp-server/dist/cli-entry.js` 分项 `args[]`（严防含空格路径断裂）并同步注入 Hook `--palace <dir>`；② 分别按 Cursor（`config=` Base64 `{command,args}`）与 VS Code（`vscode:mcp/install?` URL 编码 `{name,type:"stdio",command,args}`）异构 Schema 生成原生深链；③ 同步更新 `pack-npm-bundle.mjs:116` `--help` 替换锚点确保单包冒烟测试 100% 绿灯。 | 彻底消除单包 `dispatcher.ts` 帮助文本字符串替换脆弱点与跨平台反斜杠转义错误。 |
| **Wave 2B**<br>档位记忆与脱敏自检 | `schemas/palace-manifest.schema.json`、`packages/contracts/src/types/manifest.ts`、`packages/palace-fs/src/manifest-loader.ts`、`packages/cli/src/commands/{init,doctor}.ts` | ① `$defs.LocalBinding.properties` 新增可选 `install_profile?: "core" \| "obsidian" \| "full"`（缺省 `"core"`），同步更新 `mergeLocalBindings` 白名单并单测验证 `pcos mount`/`unmount` 重写 `.pcos/local.yaml` 时无损保留该字段；`pcos init` 支持 `--profile`；② `pcos doctor` 新增 `--issue-report`，直接复用 `@pcos/gatekeeper` 的 `scrubLocalUserPaths` + `STRONG_PREFIX_SECRET_RULES` + `PUBLIC_PII_RULES` 并抹除 `palaceRoot`/`homedir`/用户名/主机名/`local.yaml` 绑定值，输出可直接粘贴至 GitHub Issue 的 Markdown 诊断块且不报未选装层假阳性警告。 | 存量无 `install_profile` 的 `.pcos/local.yaml` 免迁移直读；零重复维护第三套脱敏正则。 |
| **Wave 3**<br>零守护报错主动召回 | `packages/host-sync/src/hook/{runner,failure-recall,context-injector}.ts`、`packages/host-sync/tests/failure-recall.test.ts` | 新增 `PostToolUseFailure` 处理器：① 通过 `--palace` / `PCOS_PALACE_ROOT` 解析宫殿，以 `new DatabaseSync(dbPath, { readOnly: true, timeout: 35 })` 打开 `.pcos/palace.db`（库忙或缺失立即静默返回 `{}`）；② 从失败输出提取错误码/符号/CJK 词元，逐词双引号包裹转义匹配 `docs_fts_u61` / `docs_fts_tri`，强制 `JOIN documents d ON d.rowid = docs_fts_*.rowid` 读取主表纯净 `d.title`/`d.summary` 并将 `docs_fts_u61.body` 按 `\0` 截断二元组增强串；③ 强制过滤 `status = 'active'`、排除 `project-state` 与 `defects\|backlog\|readme\|home` 账本、限定 `getActiveMountIds()`，且对 `effective_ring = 'ring-3'` 校验 `rel_path`/`code_anchors_json`/`ext_json` 归属当前工作区 `repo_id`；④ 按 `(conversationId, errorFingerprint)` 冷却去重，Top-2 结果限 `<= 600 tokens` 并包裹 `<untrusted_reference>`，P95 `<= 50 ms`。 | 完整封死 FTS5 标点语法崩溃、`\0` 增强串泄漏、跨仓 `ring-3` 串台、WAL `0ms` 锁冲突与同错重试刷屏 6 大隐患。 |
| **Wave 4**<br>零构建宣传门户 | `docs/site/{index.html,styles.css,app.js}`、`docs/site/assets/*.svg`、`.github/workflows/pages.yml`、`README.md`、`README.zh-CN.md`、`docs/INSTALL.md` | ① 构建零框架、零 `.woff2` 二进制、内联严格 CSP、全相对路径（`./`）静态门户：统一采用方案 B 暖纸墨印（Architectural Monograph：暗色 `#141311`–`#24221e` 火山墨 / 亮色 `#f7f5f0`–`#fdfcf9` 暖档案纸 + `#d97757`/`#b85332` 朱砂方印 Token）、`<head>` 无闪烁三态主题与中英双语切换、`1440×900` 首屏衬线 H1 + `PLATE I` AST 漂移与检索交互图版（CTA 与 `2.19 ms` / `649t` / `0 deps` 三项 `tabular-nums` 指标 100% 首屏可见）、破圈四场景与双平台分列 SLA 账册表、带实时宫殿路径输入框的 OS + 7 宿主一键配置/深链精密控制台（CSS `::before` `$` 提示符 + 青苔印章复制反馈，未填真实路径前引导 `npx -y palacekernel mcp-config` 防空路径写坏 IDE）、专著索书表 `<details>` 折叠 CLI/FAQ、无 `blur()` 的丝滑过渡与 `prefers-reduced-motion` 降级；② 新增仅监听 `docs/site/**` 与 `workflow_dispatch` 的 `pages.yml`（`upload-pages-artifact` + `deploy-pages`）；③ 同步升级 `README*.md` 与 `INSTALL.md` 一键接入指引。 | `pack-npm-bundle.mjs --smoke-test` 验证 `.tgz` 零字节膨胀；`pre-push-guard.mjs --include-untracked` 全绿。 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :---: | :--- | :--- |
| Step 0 (立项与全仓文档闭环) | `2026-12-30 00:55` | `2026-12-30 01:25` | `d59194c` | `docs(multi)` (Tier 2) | 完成 `ADR-0003`、`PLAN-0011`、`ROADMAP.md` 及全仓活态设计/规范文档联动更新，通过前置与完工双独立子代理红队审计 |
| Wave 1 (治理棘轮与命令防呆) | `2026-12-30 09:22` | `2026-12-30 10:08` | `d3599c9` | `feat(multi)` (Tier 2) | 完成 `docs-claims.test.mjs`、`adr-backflow-check` 数字章节锚点修复（`DEF-043` 闭环，全仓 `13` 边 `0` 违规）、`docs/site/` 行数与导入边界守卫、`pre-push --include-untracked`、`pack-npm-bundle` 脏源树检查及 `@pcos/host-sync` 可选 `PreToolUse` `command-guard.ts`（`344/347` 单测 0 失败、`411.5 KB` 冒烟通过、双独立子代理 `PASS`） |
| Wave 2 (多宿主一键接入与脱敏自检) | `2026-12-30 10:21` | `2026-12-30 11:15` | `7530605` | `feat(multi)` (Tier 2) | 完成 `pcos mcp-config` 七宿主与通用 JSON/Codex TOML/单行 CLI/Cursor Base64 与 VS Code URL 原生深链（同步对齐 `pack-npm-bundle` 帮助锚点与 16 子命令 `docs-claims` 门禁）、`.pcos/local.yaml` `install_profile`（`init`/`mergeLocalBindings`/`mount`/`unmount` 全链路保真）及复用 `@pcos/gatekeeper` `18+4` 规则集的 `pcos doctor --issue-report` 零隐私泄漏诊断（`353/356` 单测 0 失败、`422.9 KB` 单包冒烟通过、前后双独立子代理 `PASS`） |
| Wave 3 (零守护报错主动召回) | `2026-12-30 11:36` | `2026-12-30 12:28` | `49fb183` | `feat(multi)` (Tier 2) | 完成 `hook/failure-recall.ts`（`391L`）、`runner.ts`（`351L`）`PostToolUseFailure` 接入与 `--self-test` 召回/冷却断言（零新增 DAG 边、惰性 `node:sqlite` `{ readOnly: true, timeout: 35 }`、2-stat 配置缓存、`tier1Tokens` 优先点查、`CTE Top-64` + `stmt.iterate` 流式 `accept` 回退、锚定 `repo_id` 与固定路由/冲突一票否决 `ring-3` 隔离、非标准 JSON 回退提取、`\0` 截断与 `docKey`/内容 `<(?=\s*\/)`/`<untrusted_reference>` 转义、`<= 600t` 封顶），并将 `command-guard.test.ts` 迁入串行批次；`failure-recall.test.ts` `10/10` 全绿（前序全仓 `363/366`、`0` 失败），万级文档 40 次查询实测 `P50=6.32 ms` / `P95=11.95 ms`（`<= 50 ms`） |
| Wave 4 (零构建 GitHub Pages 门户) | `2026-12-30 15:04` | `2026-12-30 17:37` | `3675d02` / `d283ab8` | `feat(multi)` / `refactor(multi)` | 完成零构建静态门户 `docs/site/`（11 文件，暖纸墨印方案 B 统一视觉与叙事，单 JS `<= 334L`、单函数 `<= 30L`）、路径隔离 `.github/workflows/pages.yml`、双语 `README*.md`（合计 `11,986B <= 12,090B`）与 `docs/INSTALL.md` 一键接入升级、`ADR-0003` 转 `active` 与全仓台账收口，以及 `tests/tooling/showcase-site.test.mjs`（`112` 组 `mcp-presets` × `pcos mcp-config` 1:1 矩阵对拍、严格 CSP/零外链/零 `.woff2` 断言）；`pack-npm-bundle --smoke-test` 实测 `443,958B`（`433.6 KB`，`docs/site/` 增量 `0 bytes`），`browser` 实机核验 `1440×900` / `375×812` 双主题双语 `6/6 PASS`，前置与完工双独立红队审查 `PASS` |
| CI 验收加固 (`command-guard`) | `2026-12-30 21:50` | `2026-12-30 21:58` | `08eeefb` | `fix(host-sync)` (Tier 1) | 远端首跑 `windows-latest` 检出 `command-guard.ts` `500 ms` Git 子进程超时偶发误放行，合并 `rev-parse --show-toplevel --show-prefix` 并将超时提至 `3000 ms` 后，远端三系统 CI Run `52764158213` 达成 **6/6 PASS**（10k `SLA-4 P95=1.613 ms`，`EXT-003 4/4 PASS`）且 Pages Run `52761657125` 线上实机抽检 0 报错 |
| `v1.6.0` 版本锁步与归档 | `2026-12-30 21:59` | `2026-12-30 22:05` | `3c5eb48` (`v1.6.0`) | `chore(multi)` (Tier 2) | 18 处 `[monorepo-version-lockstep]` 统一升至 `1.6.0`，发布 100% 脱敏 [`RELEASE-v1.6.0.md`](../releases/RELEASE-v1.6.0.md)，同步 `README*.md`、`docs/site/index.html`、`docs/INSTALL.md`、`ROADMAP.md` 与全仓索引并归档 `PLAN-0011` |

---

## 5. 全量验证标准与验收门禁（Verification Gates）

### 5.1 本立项准备阶段（Step 0）即时关闭门禁
- `pcos_run(tool_id="adr-backflow-check")`: 校验 `ADR-0003` 全部 4 条 `caused_by` 小写锚点（`#q8`/`#q10`/`#h7`/`#h11`）与 `01-PRD.md` 双向回引 **`ADR-0003` 0 违规**（存量冻结 `ADR-0002` 数字章节号历史提示保持只读不越界修改）；
- `node scripts/pre-push-guard.mjs --include-untracked`: 全仓（含未跟踪文件）公开仓模式密钥、PII、本机路径与私词扫描 **0 告警 / 0 阻断**；
- `node scripts/check-file-limits.mjs`: 600 行上限与 11 包 29 边 DAG **0 告警 / 0 阻断**；
- 全仓 Markdown 相对路径与标题锚点扫描 + `ADR-0003`/`PLAN-0011`/`ROADMAP.md` `Core 6` Frontmatter（`summary <= 120` 字符、`visibility: public`）校验 **100% 通过**；
- `npm.cmd test`: 现役自动化测试全绿零退化；
- **独立子代理完工终审（Red-Team Post-Write Audit）**：确认全套立项文档与宫殿 `BACKLOG.md` 100% 闭环无死角。

### 5.2 后续实施阶段（Wave 1–4）硬性准出门禁（对齐 `06-TEST-AND-ACCEPTANCE.md` `AC-25` ~ `AC-28`）
- **`AC-25`（文档即测试、回流工具修复与脏树防呆）**：`docs-claims.test.mjs` 全绿（0 死链、`AGENTS.md <= 45L`、CLI/MCP 1:1 对齐、`ROADMAP.md` `<=14d` 停滞检测）；`adr-backflow-check.mjs` `--self-test` 通过且全仓 `pcos_run(tool_id="adr-backflow-check")` 达成 `ok: true`（`0` 违规，`DEF-043` 闭环）；`pre-push --include-untracked` 准确阻断未忽略 `scratch/` 脏文件。
- **`AC-26`（零摩擦接入与零泄漏诊断）**：`pcos mcp-config` 在 Windows（含空格路径与 `cmd /c npx`）及 POSIX 生成的 7 宿主 JSON/CLI/深链 100% 可解析；`mount`/`unmount` 保真 `install_profile`；`pcos doctor --issue-report` 对注入的本机路径、主机名与 18+4 密钥/PII 检出泄漏数为 **`0`**。
- **`AC-27`（零守护报错主动召回与命令防呆）**：`PostToolUseFailure` 在含恶意引号/括号/布尔词的编译器报错下 **0 FTS5 异常**、**0 `\0` 二元组残留**、**0 跨仓 `ring-3` 泄漏**，10,000 篇规模下 P95 **`<= 50 ms`** 且输出 **`<= 600 tokens`**；`PreToolUse` 100% 拦截 `--no-verify` 与脏树 `git add .`。
- **`AC-28`（零构建宣传门户品质）**：`docs/site/` `0` npm 依赖、`0` `.woff2` 二进制、`0` 外部网络请求、单文件 `<= 2 MB`、`pack-npm-bundle.mjs --smoke-test` 验证 `.tgz` 体积增量 **`0 bytes`**；浏览器实机核验 `1440×900` 首屏 CTA/KPI 不裁切、`375×812` 零横向溢出、亮/暗主题零闪烁。
- **全套既有基线零退化**：`npm.cmd run build`、`npm.cmd run typecheck`、`npm.cmd test`（3 OS 矩阵）、`npm.cmd run bench`（10k 文档 `SLA-1`~`SLA-7` + `EXT-003` 4 桶召回基准）全部绿灯。

---

## 6. 回滚预案（Rollback Plan）

- **代码与工作流回滚**：Wave 1–4 均按独立原子 Commit 合入，任一波次可独立 `git revert <wave_sha>` 回退至 `02c6003`；删除 `.github/workflows/pages.yml` 与 `docs/site/` 对微内核编译、测试及 `palacekernel` npm 单包 **零耦合影响**。
- **本机配置回滚**：`.pcos/local.yaml` 的 `install_profile` 为可选向后兼容字段，移除后自动按默认 `"core"` 运行，无需重建 `.pcos/palace.db` 或 `.pcos/telemetry.db`。
