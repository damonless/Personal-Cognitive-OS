---
id: pcos-adr-0003-static-showcase-and-event-driven-host-hooks
type: adr
title: ADR-0003：确立零构建静态宣传门户隔离、四事件无守护钩子与本机生态档位契约
status: active
updated: 2026-12-30
summary: 界定 Q10-A 零构建静态门户与微内核物理隔离，扩展无守护四事件宿主钩子（报错只读召回与命令防呆）及 local.yaml 档位契约。
tags:
  - adr
  - architecture
  - showcase
  - host-sync
  - onboarding
  - governance
visibility: public
caused_by:
  - "pcos-doc-01-prd#q8"
  - "pcos-doc-01-prd#q10"
  - "pcos-doc-01-prd#h7"
  - "pcos-doc-01-prd#h11"
supersedes: []
---

# ADR-0003：确立零构建静态宣传门户隔离、四事件无守护钩子与本机生态档位契约

- **状态**：`active`（随 [`PLAN-0011`](../plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) Wave 1–4 全量落地生效）
- **日期**：2026-12-30
- **目标版本**：`v1.6.0`
- **Commit 关联 Key**：`[showcase-zero-kernel-and-tarball-coupling]`, `[hook-failure-recall-readonly-zero-dag]`, `[local-install-profile-and-issue-scrub]`
- **影响范围（Canonical Scopes）**：`contracts`, `palace`, `host-sync`, `cli`, `tooling`, `docs`
- **反向回流影响（`caused_by`）**：回流补充 [`../01-PRD.md`](../01-PRD.md)（`Q8`、`Q10`、`H7`、`H11`）及 [`../03-UX-INTERACTION.md`](../03-UX-INTERACTION.md)（§5.1、§6）。

---

## 1. 背景与待解问题

`v1.5.0` 与 `PLAN-0010` 完成了 `palacekernel` 零依赖单包 `npx` 分发与三平台 CI 基建，但在迈向公网高频开发者自助采用与长周期防退化治理时，暴露出四项结构性缺口：

1. **`Q10-A` 对“纯静态开源宣传门户”与“运行态 Web UI”未做物理切分**：`01-PRD.md#q10` 规定永久禁止任何 HTML 模板或前端构建工具进入 `packages/*` 微内核；但面向 GitHub 访客的零构建交互式宣传页（架构动态信号图、7 宿主一键 MCP 配置切换与原生 IDE 深链、折叠式 CLI/FAQ）需要明确合法落位目录、零入包边界与二进制字体禁令。
2. **纯“拉模式”记忆召回在工具报错瞬间存在盲区**：现役 `pcos-antigravity-hook`（`H7` / `H11`）仅监听 `PreInvocation` 与 `Stop`。当宿主 Agent 跳过前置检索直接执行编译或测试并遭遇报错时，既有避坑卡无法自动介入；同时钩子层缺少可选的 `PreToolUse` 危险命令前置防呆。
3. **跨平台多宿主首次 60 秒接入与 Issue 排障摩擦偏高**：用户在 Windows / POSIX 手改静态 MCP JSON 极易触发反斜杠转义与空格路径错误；`pcos doctor` 缺少面向可选生态层（Layer B Obsidian / Layer C Python 编目）的本机选装记忆与一键脱敏 Issue 诊断输出。
4. **缺少“文档即测试”与重复缺陷自动转门禁的刚性棘轮**：公开文档死链、CLI/MCP 导出命令与文档口径漂移尚未纳入自动化测试；同类工程缺陷向静态 CI 门禁转化的触发阈值尚未写入工程标准。

---

## 2. 拍板决策

### 2.1 `Q10-A` 细化：零构建静态宣传门户（`docs/site/`）与微内核双物理隔离

保持 **`packages/*` 微内核永久零 HTML 模板、零前端构建链、零浏览器运行时** 不变，显式批准在 `docs/site/` 下建设零依赖静态 GitHub Pages 宣传门户：

| 约束维度 | 硬性工程契约 |
| :--- | :--- |
| **物理与打包隔离** | 仅存放在 `docs/site/`（相对路径引用 `./styles.css`、`./app.js` 以兼容 `/Personal-Cognitive-OS/` 子路径）；`scripts/pack-npm-bundle.mjs` 白名单保持排除 `docs/site/`，对 `palacekernel` `.tgz` 体积增量为 **`0 bytes`**。 |
| **零构建与零二进制字体** | 根 `package.json` **零新增**构建依赖；严禁提交 `.woff2`/`.ttf` 字体二进制入 Git，统一采用 CSS 系统无衬线/等宽回退字体栈，并内联严格 `<meta http-equiv="Content-Security-Policy">` 阻断一切外部运行时 CDN 请求。 |
| **反巨石与守卫纳入** | `docs/site/**/*.js` 纳入 `scripts/check-file-limits.mjs` 单文件 `<= 600` 物理行门禁；全量 `.html`/`.css`/`.js`/`.svg` 受 `pre-push-guard.mjs` 公开仓模式扫描（示例路径统一使用 `D:/palaces/my-palace` 或 `/opt/palaces/my-palace` 安全占位符，单文件 `<= 2 MB`）。 |
| **视觉与交互护栏** | 统一采用方案 B 暖纸墨印（Architectural Monograph）设计系统——暗色火山墨（`#141311`→`#24221e`）与亮色暖档案纸（`#f7f5f0`→`#fdfcf9`）Token、朱砂陶土方印强调色（`#d97757` / `#b85332`·`#a84828`，全阶满足 WCAG AA）、零二进制衬线/无衬线/等宽三栈排印、`<head>` 同步无闪烁三态主题切换、`1440×900` 首屏不裁切 CTA 与 3 项 `tabular-nums` 核心指标、交互式 `PLATE I` AST 漂移实证图版、实时路径驱动 7 宿主 JSON/TOML/CLI/IDE 深链生成台、禁用 `filter: blur()` 滚动闪烁并完整适配 `prefers-reduced-motion: reduce`；由路径隔离的 `.github/workflows/pages.yml`（`actions/upload-pages-artifact` + `actions/deploy-pages`）独立发布。 |

### 2.2 四事件无守护宿主钩子扩展（零 DAG 增边、只读 `node:sqlite` 报错召回）

在不改变 **11 包 5 层 29 边 DAG**（`@pcos/host-sync` 依赖集严格保持 `{ contracts, palace-fs, telemetry }`，绝不新增 `host-sync -> index-engine` 同层边）与 **`H11` 零常驻守护进程** 的前提下，将 `HookEventName` 从 2 事件扩展为 4 事件（`'PreInvocation' | 'Stop' | 'PreToolUse' | 'PostToolUseFailure'`）：

1. **`PostToolUseFailure` 零守护本地报错召回（P95 `<= 50 ms`，零 API Key）**：
   - **定位与锁容错**：优先通过 CLI `--palace <dir>` 或 `PCOS_PALACE_ROOT` 定位外部代码仓关联宫殿；以 `new DatabaseSync(dbPath, { readOnly: true, timeout: 35 })` 只读打开 `.pcos/palace.db`，兼顾并发写锁容错与 `50 ms` 延迟上限，异常或库缺失一律静默放行（返回 `{}`）。
   - **双 FTS5 安全转义、主表 `JOIN` 与 `\0` 截断**：从失败命令退出码与有界 `stderr`/`stdout` 尾部提取错误码、标识符与 CJK 词元，逐词执行双引号包裹转义（`"${token.replace(/"/g, '""')}"`）匹配 `docs_fts_u61` / `docs_fts_tri`，并强制 `JOIN documents d ON d.rowid = docs_fts_*.rowid` 从主表直接读取纯净 `d.title` 与 `d.summary`（避开 `docs_fts_u61` 标题/摘要尾部的空格分隔二元组增强串）；若截取 `docs_fts_u61.body` 正文片段则强制按 `\0` 截断尾部增强串。
   - **保密天花板与 `repo_id` 跨仓硬隔离**：仅检索 `status = 'active'` 且 `mount_id` 属于 `loadPalaceConfig().registry.getActiveMountIds()` 的文档；硬排除 `type = 'project-state'` 及 `(?:^|/)(?:defects|backlog|readme|home)\.md$` 运行态账本；对 `effective_ring = 'ring-3'` 实例记忆强制核验 `rel_path` / `code_anchors_json` / `ext_json` 匹配当前工作区 `repo_id`，未匹配严禁跨仓召回。
   - **防刷屏冷却与防注入包裹**：在 `HookConversationState` 按 `(conversationId, errorFingerprint)` 执行同错冷却去重；命中 Top-2 避坑卡严格裁剪至 `<= 600 tokens` 并以 `<untrusted_reference>` 标签包裹返回。
2. **`PreToolUse` 可选命令级防呆**：扩展 `HookOutputPayload` 支持 `{ readonly decision: 'block'; readonly reason: string }`，在开启守卫的宿主会话中物理阻断含 `--no-verify` 绕过参数、工作树存在未跟踪 `scratch/` 或禁用产物时的无范围 `git add .`/`-A`，以及未经显式授权的远端推送动作。

### 2.3 本机生态档位记忆（`.pcos/local.yaml`）与零重复脱敏诊断

1. **本机档位持久化落 `.pcos/local.yaml`（非 `palace.yaml`）**：
   - 在 `schemas/palace-manifest.schema.json` 的 `$defs.LocalBinding.properties`、`packages/contracts/src/types/manifest.ts` 及 `packages/palace-fs/src/manifest-loader.ts`（`mergeLocalBindings` 白名单与 `mount`/`unmount` 回写链路）新增可选字段 `install_profile?: "core" | "obsidian" | "full"`（缺省按 `"core"` 解析，存量 `local.yaml` 100% 零迁移兼容），确保 `palace.yaml` 保持跨机器纯净可迁移。
2. **多宿主配置生成器（`pcos mcp-config`）与一键脱敏诊断（`pcos doctor --issue-report`）**：
   - `pcos mcp-config` 统一处理单包 `npx`（含 Windows GUI 宿主 `cmd /c npx` 兼容）与源码 `packages/mcp-server/dist/cli-entry.js` 分发路径、含空格路径分项 `args[]`，以及 Cursor Base64 与 VS Code URL 编码两套异构深链 Schema（同步对齐 `pack-npm-bundle.mjs` `--help` 注入点）。
   - `pcos doctor --issue-report` 直接复用 `@pcos/cli -> @pcos/gatekeeper` 既有合法依赖边导出的 `scrubLocalUserPaths`、`STRONG_PREFIX_SECRET_RULES` 与 `PUBLIC_PII_RULES`，并额外抹除 `palaceRoot`、用户主目录、用户名、主机名与 `local.yaml` 绑定路径，同时按 `install_profile` 抑制未选装 Layer B/C 的假阳性告警。

---

## 3. 备选方案与否决理由（Rejected Alternatives）

| 备选方案 | 核心优势 | 否决理由（硬伤/成本） |
| :--- | :--- | :--- |
| **方案 A：引入 Vite/React 构建宣传站并提交 `.woff2` 字体** | 组件生态丰富，排版字体完全一致 | 增加 npm 依赖攻击面与构建维护负担，二进制字体污染纯文本 Git 历史，违背零依赖极简基因 |
| **方案 B：让 `@pcos/host-sync` 直接导入 `@pcos/index-engine` 执行报错检索** | 可直接复用 `executeSearch` 函数 | 新增 Layer 2 同层横向依赖边（29 边膨胀至 30 边），破坏分层解耦并增大 Hook 冷启动加载体积 |
| **方案 C：将 `install_profile` 写入 Git 跟踪的 `palace.yaml`** | 无需修改 `$defs.LocalBinding` Schema | 同一宫殿在服务器（仅 `core`）与个人桌面（`full`）共享 Git 同步时会互相覆盖本机环境档位 |
| **方案 D：通过劫持系统 `git` `PATH` Shim 或后台常驻守护进程采集报错** | 可脱离宿主 Hook 独立捕获 | 严重违背 `H11` 零常驻守护不变量，且篡改公网开源用户 `PATH` 中的 `git` 会引发严重安全信任危机 |

---

## 4. 系统不变量与影响边界（Invariants）

- `[showcase-zero-kernel-and-tarball-coupling]`：`docs/site/**` 永不进入 `packages/*` 与 `palacekernel` npm 单包（`0 bytes` 增量），零构建依赖、零 `.woff2` 入库、零外部运行时 CDN，单文件 `<= 2 MB` 且 `.js` 受 `<= 600` 行门禁约束。
- `[hook-failure-recall-readonly-zero-dag]`：`PostToolUseFailure` 仅通过内置 `node:sqlite`（`{ readOnly: true, timeout: 35 }`）只读访问 `.pcos/palace.db`，零新增 DAG 边，强制 `\0` 截断、FTS5 双引号转义、活跃挂载与 `ring-3` `repo_id` 隔离、同错冷却及 `<= 50 ms` P95 / `<= 600t` `<untrusted_reference>` 预算。
- `[local-install-profile-and-issue-scrub]`：`install_profile` 仅存储于 `.pcos/local.yaml`（缺省 `"core"` 向后兼容）；`pcos doctor --issue-report` 复用 `@pcos/gatekeeper` 规则集实现本机路径、主机身份与 `18+4` 密钥/PII 零泄漏输出。

---

## 5. 验证方式

1. **契约与双向回流校验**：运行 `pcos_run(tool_id="adr-backflow-check")` 验证本 ADR `caused_by` 小写锚点与 `01-PRD.md` 回引 100% 闭合；运行 `check-file-limits.mjs` 确认 11 包 29 边 DAG 零变更。
2. **Wave 1–4 量化验收（`PLAN-0011` `AC-25` ~ `AC-28`）**：
   - `tests/tooling/docs-claims.test.mjs` 全仓死链、`AGENTS.md <= 45L`、CLI/MCP 口径与 `ROADMAP.md` 14 天新鲜度测试通过；
   - `pcos mcp-config` 七宿主 Windows/POSIX 含空格路径与深链解码单测、`local.yaml` `mount`/`unmount` 档位保留单测、`doctor --issue-report` 脱敏向量回归通过；
   - `PostToolUseFailure` 恶意标点栈回溯零 FTS5 崩溃、跨仓 `ring-3` 零串台与 `<= 50 ms` P95 压测通过；
   - `pack-npm-bundle.mjs --smoke-test` 验证 `docs/site/` 对 `.tgz` 零字节增量且 `pre-push-guard.mjs --include-untracked` 零告警通过。
