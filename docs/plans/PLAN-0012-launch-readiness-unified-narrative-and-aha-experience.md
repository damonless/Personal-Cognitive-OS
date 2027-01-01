---
id: pcos-plan-0012-launch-readiness-unified-narrative-and-aha-experience
type: plan
title: PCOS 推进计划书 · PLAN-0012：发布前口径统一、防漂移工程棘轮、60 秒 Aha 闭环与分阶段破圈
status: archived
updated: 2027-01-02
summary: 规划单一 v1.7.0 发布：仓库更名 palacekernel、渠道修补、防漂移棘轮、跨宿主防腐烂统一叙事、CLI/计数修复及 60 秒 Aha 闭环。
tags:
  - plan
  - launch
  - narrative
  - governance
  - onboarding
  - palacekernel
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0012：发布前口径统一、防漂移工程棘轮、60 秒 Aha 闭环与分阶段破圈（Target: `v1.7.0`）

> **计划编号**：`PLAN-0012` · **文件命名**：`docs/plans/PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md` · **目标版本**：`v1.7.0`（单一发版；Wave 1–5 全闭环并已收口发布 `v1.7.0`） · **状态**：`completed`（Wave 1–5 全闭环 · [`RELEASE-v1.7.0.md`](../releases/RELEASE-v1.7.0.md) · frontmatter 使用合同值 `status: archived`）
> **基线 Commit**：`0cfbe7a`（`v1.6.0`） · **立项时间**：`2026-12-31 21:20 +08:00` · **动工时间**：`2027-01-01 18:25 +08:00` · **完工时间**：`2027-01-02 03:08 +08:00`

---

## 1. 背景与已核实问题清单（Why — 独立实证裁决）

经独立核查 `v1.6.0` 全渠道现状、一手源码、`npm view` 与 `gh` 远端状态，确认上线前阻断问题集中在**四类结构性根因**：① 渠道交付缺陷（npm 展示中文 README 且断链、Release 404、About 缺官网、缺 OG）；② 口径分裂与防漂移门禁盲区；③ 定位自相矛盾且埋没 3 张高价值王牌（跨 7 宿主反 `CLAUDE.md` 腐烂、`PostToolUseFailure` 12 ms 报错自召回、Ring 0–3 雇主隔离退场）；④ 缺少 60 秒可执行 Aha 体验并存留数处首次上手体验缺陷。

| 编号 | 已核实现象与实证锚点 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | `npmjs.com` 页面默认展示 `README.zh-CN.md`（`npm view palacekernel@1.6.0 readmeFilename` 实测），且包内不含 `docs/` 导致图片与文档链接全断；npm `homepage` 仍指向仓库 `#readme` 而非门户。 | `scripts/pack-npm-bundle.mjs` 同时打入 `README.md` 与 `README.zh-CN.md` 且未将相对路径重写为版本锚定绝对 URL，缺少打包产物断言。 | `P0` | `scripts/pack-npm-bundle.mjs`、`tests/tooling/npm-bundle.test.mjs` |
| `I-02` | GitHub 仓库 About `homepageUrl` 为空；`v1.6.0` Release 正文含 3 处相对链接（`../plans/`、`../adr/`）在 Release 页均返回 HTTP 404，开头堆砌 15 个 SHA 与内部编号，且漏挂 42s 演示 MP4；门户 `docs/site/index.html` 缺 `og:*`、`twitter:*`、`canonical` 与 1200×630 PNG 分享图。 | Release 发布沿用内部验收单直贴、缺少链接重写脚本；`tests/tooling/showcase-site.test.mjs` 禁止所有 `https://` `<link>`（需为 `rel="canonical"` 开窄白名单）。 | `P0` | `docs/releases/RELEASE-v1.6.0.md`、`docs/site/index.html`、`tests/tooling/showcase-site.test.mjs`、GitHub Repo/Release |
| `I-03` | 四入口定位与品牌严重分裂（README 写“AI 编码宿主认知微内核”，门户写“全领域记忆”，npm 写“Obsidian 记忆宫殿”，Release/CONTRIBUTING 写 `PCOS`）；同时 `PCOS` 在海外通用语义撞车医学缩写，且需正面区分爆款 `MemPalace`；README 字节预算 `12,090 B` 仅余 `104 B`。 | 缺乏对外单一产品名与统一主定位协议；此前建议拆成“编程主定位 + 社媒纯 Markdown 副定位”会制造二次渠道分裂并导致社媒流量落地跳出。 | `P0` | `README.md`、`README.zh-CN.md`、`docs/site/i18n-data.js`、`docs/COMPARISONS.md`、`CONTRIBUTING.md`、`package.json` |
| `I-04` | 4 份 `hero-*.svg`、`docs/site/index.html`、`README*.md`、`docs/COMPARISONS.md`、`benchmarks/README.md`、`docs/INSTALL.md` 仍残留 `v1.5.0` 与旧数 `2.19 ms / 18× / 649t`（实测 Linux `v1.6.0` 为 `1.613 ms / 648t`）；`docs/assets/hero-*.svg` 与门户版本失步且残留禁用低对比色 `#7E786C` / `#7A7467`；首页漏标 `EXT-003` 样本量、`COMPARISONS.md` 未标竞品延迟为估算。 | 缺少机器可读的指标单一事实源（SSOT），视觉资产硬编码版本号，`docs-claims.test.mjs` 未覆盖 SVG/指标/对比文档口径。 | `P0` | `benchmarks/claims-ssot.json`（新建）、`docs/assets/*`、`docs/site/assets/*`、`tests/tooling/docs-claims.test.mjs`、`tests/tooling/showcase-site.test.mjs` |
| `I-05` | 门户中文模式残留 ≥15 处未译 HTML 节点、未译 `<title>` 与 Recall SVG 内 7 处 `<text>`；含“建筑专著/会计账册/索书表”生硬直译；第 06 节用裸 `pcos` 命令；Hook 面板对 8 Tab 常驻但实为 Antigravity 专用；“7 宿主 vs 8 Tab”与 `649t` vs `451t+371t` 无口径说明；390px 表格横滚且部分标签仅 `9.6–10.5px`；`docs/INSTALL.md` 漏列 VS Code 且 JSON 格式不适用 VS Code。 | `showcase-site.test.mjs` 仅核对已标 `data-i18n` 的 key 对称性，未拦截未标节点与文档漂移。 | `P1` | `docs/site/{index.html,i18n-data.js,styles.css,app.js}`、`docs/INSTALL.md`、`tests/tooling/showcase-site.test.mjs` |
| `I-06` | 新用户执行 `init` 后仅得 13 篇 `README.md` 骨架，`search --level L0` 因过滤 `readme.md` 返回 `0` 篇 `ring-0` 个人文档，且无下一步引导；随后执行 `search` 再跑 `doctor` 会令 `total_docs` 从 **`13` 跳变到 `33`**（新发现实锤 Bug）。 | `init` 与 `doctor` 未执行 `projectEnabledKitsIntoDb`，而 `search`/`index`/`inspect`/`PcosMcpServer.open` 会将 20 篇启用 Kit 虚拟文档写入 `palace.db`，`doctor` 统计全表导致计数随调用顺序跳变。 | `P1` | `packages/cli/src/commands/{init,doctor,audits}.ts`、`packages/index-engine` |
| `I-07` | CLI 首次上手摩擦点：`palacekernel --palace x mcp` 参数反序报错退出（`EXIT=2`）；子命令 `--help` 被全局拦截仅打 9 行总帮助；Node `< 22.5` 无友好预检直接崩；`mcp-config` 人类模式漏打 `config_path_hint` 与 `deeplink`；`attachStdio` 未监听 `stdin` `end`/`close` 导致跳过 `server.close()`（注：Windows 已因 `watcher.unref()` 在 `678 ms` 自退，不留孤儿进程但缺优雅关库）。 | `scripts/pack-npm-bundle.mjs` 仅判断 `argv[0] === 'mcp'` 且缺版本守卫；`dispatcher.ts` 全局早退 `--help`；`mcp-config.ts` 默认只打 `config_text`；`server.ts` `attachStdio` 未挂 EOF 回调。 | `P1` | `scripts/pack-npm-bundle.mjs`、`packages/cli/src/{dispatcher.ts,commands/mcp-config.ts}`、`packages/mcp-server/src/server.ts` |
| `I-08` | 即使开发者群体，Star 转化意愿也仅 `3/5`：缺少 60 秒零配置“Aha 时刻”（看懂“跨会话记住 → 重构标红 `STALE` → 报错 12 ms 自召回 → 密钥拦截”），主表埋没 `PostToolUseFailure` 报错自召回，仓库当前仅 `1 Star / 0 Closed Issues` 存在冷启动信任孤岛。 | 现有 `init` 偏空骨架、门户 `PLATE I` 仅单步切换、Hero GIF 停留在 10 秒旧参数动画，缺可执行体验入口与公开种子验证闭环。 | `P1` | `packages/cli/src/commands/demo.ts`（新建）、`docs/site/{index.html,app.js}`、`docs/assets/`、`examples/sample-palace/` |
| `I-09` | `init --profile obsidian` 后立即执行 `doctor` 报 `WARN: Optional Layer B (.obsidian/) is missing`（注：经源码实证，`doctor-issue-report.ts` 检测的是 `.obsidian/` 而非 `integrations/`），若未闭环即向 Obsidian/Claude Desktop 用户引流会造成首跑告警反噬。 | 首次初始化尚未被 Obsidian 打开过时无 `.obsidian/`，且 `doctor` 将“尚未首次用 Obsidian 打开”等同于配置缺损告警。 | `P2`（Wave 2 破圈硬前置） | `packages/cli/src/commands/{init,doctor-issue-report}.ts`、`docs/site/` |

---

## 2. 已拍板决策门禁（Owner Decision Gates — Locked）

以下 4 项已于启动 Wave 1 前由项目所有者一次性拍板锁定：

| 决策号 | 议题 | 拍板结论（Locked） | 备选方案（未采纳） | 决策影响面 |
| :---: | :--- | :--- | :--- | :--- |
| **`DEC-1`** | **仓库与品牌命名收敛** | **✅ 已拍板 · 方案 1（更名为 `palacekernel`）**：GitHub 仓已由 `Personal-Cognitive-OS` 改名为 `palacekernel`（Pages 同步为 `https://damonless.github.io/palacekernel/`）；对外停用 `PCOS` 作产品名，冻结保留 `pcos_*` / `.pcos/` 为零破坏协议前缀并在文档 1 句说明。 | 方案 2（不改仓名）：保留 `Personal-Cognitive-OS` 仓名，首屏副标桥接。 | CI 徽章、Pages URL、npm `repository`/`homepage`、文档外链全量同步至 `palacekernel`。 |
| **`DEC-2`** | **对外主定位架构** | **✅ 已拍板 · 架构 C（跨宿主防腐烂记忆层）**：Wave 1–4 全渠道唯一主口径——*“One plain-Markdown memory layer across your AI tools that catches stale notes before your agent trusts them.”*（中文：*“跨 7 款 AI 工具的纯 Markdown 防腐烂记忆层——终结 `CLAUDE.md` 膨胀，代码一改就标红过期。”*），覆盖编码与多工具协作；Wave 5 另建 `/#obsidian-claude-desktop` 独立图文承接页。 | 架构 A（纯编码楔子）：放弃非编程场景直至后续阶段。 | 决定 `README*.md`、`docs/site/` 与全部社媒文案基调；**明确否决**双分裂方案。 |
| **`DEC-3`** | **发版节拍** | **✅ 已拍板 · 单一发版 `v1.7.0`**：全部波次收齐后再发 **`v1.7.0`**；Wave 1–2 不单发 `v1.6.1`，先修补线上 GitHub 仓库/About/`v1.6.0` Release 与本地打包/棘轮代码。 | 两阶段发版（先发 `v1.6.1` 止血再发 `v1.7.0`）。 | 减少一次 npm/Tag 变更 churn；线上 `v1.6.0` Release 与仓/Pages 元数据在 Wave 1 先行修补。 |
| **`DEC-4`** | **README 字节预算** | **✅ 已拍板 · `14,000 B`**：将 `tests/tooling/showcase-site.test.mjs` 的 `README_BUDGET_BYTES` 由 `12,090 B` 调至 **`14,000 B`**（约每语种 `7 KB` 封顶），以容纳“诚实边界 / Why 5 Tools / Not MemPalace / `PostToolUseFailure` / `pcos demo`”而不牺牲精炼度。 | 维持 `12,090 B` 硬限，删减旧段腾挪字节。 | 仅影响 `tests/tooling/showcase-site.test.mjs` 单常量与 `README*.md` 篇幅控制。 |

---

## 3. 架构定位、能力边界与 Non-Goals

### 3.1 严守工程不变量（零妥协）
1. **11 包 5 层 29 边零依赖 DAG 保持 100% 不变**：新增 `pcos demo` 归属 `@pcos/cli`，仅复用 `@pcos/cli` 既有合法边（`contracts`、`palace-fs`、`telemetry`、`index-engine`、`gatekeeper`、`host-sync`、`curator`），**零新增包边、零第三方运行时依赖**。
2. **5 工具 Meta-MCP 冻结 & 600 行物理上限**：`pcos_search` / `pcos_inspect` / `pcos_run` / `pcos_propose` / `pcos_curate` 工具面零增减；新增/修改的 `.ts`/`.mjs`/`docs/site/*.js` 单文件严格 `<= 400` 行软目标、`<= 600` 行硬上限；单函数 `<= 50` 行。
3. **物理双库分离与门户零入包隔离**：`.pcos/palace.db` 与 `.pcos/telemetry.db` 保持隔离；`docs/site/**` 与 `examples/**` 对 `palacekernel` npm `.tgz` 体积增量为 **`0 bytes`**，门户持续满足 Strict CSP、零 `.woff2`、零外部运行时脚本/样式请求（仅对 `<link rel="canonical">` 开窄白名单）。
4. **公开仓 100% 脱敏净空**：所有样例卡、演示工程、基准快照与截屏严格使用虚构通用标识符与安全占位路径，零私词/本机路径/真实密钥（Gatekeeper 演示用合成假前缀串须避开触发源码守卫或隔离于构造表达式）。
5. **Obsidian 运行态隔离不变量**：任何 `--profile obsidian` 引导或最小配置均严格遵守 `[obsidian-runtime-graph-gitignored]`。

### 3.2 对外传播真实能力红线（Non-Negotiable Truth Boundaries）
- **绝不宣称**：向量/语义模糊检索、对非代码笔记（PDF/视频脚本）执行 AST 验鲜、内置图形界面（GUI）、内置视频理解、或核心 npm 包内置 PDF 解析。
- **必须 upfront 明示**：所有渠道（含中文社媒与视频）均须醒目标明 **`Node.js >= 22.5` 与一次性命令行配置**；所有基准数字严格分列 Linux CI 与 Windows 实测并标注版本与样本量；`docs/COMPARISONS.md` 中未实测竞品延迟须显式标注“估算（非实测）”。

### 3.3 Explicit Non-Goals（本计划明确不做）
- 不引入 GUI 安装器、桌面客户端、后台守护进程或任何云端托管服务。
- 不修改已冻结的历史快照文档（`docs/01-PRD.md`、`docs/07-DEVELOPMENT-PLAN.md`、`PLAN-0001`–`PLAN-0011`、`RELEASE-v1.3.0`–`v1.5.0`）。
- 不以刷量、虚假评价或标题党方式拉取非目标受众流量。

---

## 4. 五波次最小变更与增长推进方案（Five Orthogonal Waves — What & How）

```mermaid
flowchart LR
    W1["Wave 1: 渠道止血与仓库更名 (palacekernel/npm/GH/OG/INSTALL)"] --> R(("v1.7.0 单一发版"))
    W2["Wave 2: 防漂移工程棘轮与 CLI 修复 (SSOT/SVG/13->33/CLI)"] --> R
    W3["Wave 3: 架构 C 统一叙事与极客透明包 (README/Portal/COMPARISONS)"] --> R
    W4["Wave 4: 60 秒 Aha 产品闭环 (pcos demo/4幕沙盒/25s实录)"] --> R
    R --> W5["Wave 5: 种子验证与 Wave 2 破圈前置 (Obsidian profile/专属图文承接页)"]
```

| 波次 / 预计工期 | 目标文件清单 | 最小无破坏改动设计 | 关键前置风险与门禁要点 |
| :---: | :--- | :--- | :--- |
| **Wave 1**<br>渠道止血与发布修补<br>（`0.5d` · 汇入 `v1.7.0`） | `scripts/pack-npm-bundle.mjs`、`scripts/render-release-notes.mjs`（新建）、`docs/site/index.html`、`docs/site/assets/og-card.png`（新建）、`docs/INSTALL.md`、`README*.md`、`tests/tooling/{npm-bundle,showcase-site,ecosystem-guards,governance-scripts}.test.mjs`、GitHub Repo/Release | ① `stagePalaceKernelBundle` 仅打入英文 `README.md`（剔除 `README.zh-CN.md`），确定性重写相对图片/文档路径为版本锚定 `raw.githubusercontent.com` / `github.com/.../blob/v<ver>/...`，并将 npm `homepage` 改为 GitHub Pages URL；② 新增 `scripts/render-release-notes.mjs`（≤150 行），自动把用户向 Highlights + 一行 `npx` 置顶并重写全部 `../` 为绝对 GitHub URL（同步修补线上 `v1.6.0` Release 正文与挂载 42s MP4）；③ 按已拍板 `DEC-1` 完成 GitHub 仓更名 `palacekernel`、About `homepageUrl`、Topics 与最小文档 URL 同步；④ 门户补 `og:*`、`twitter:*`、`<link rel="canonical">` 与 1200×630 无版本号 PNG，窄放行 `showcase-site.test.mjs` 仅允许 `rel="canonical"` 外链；⑤ 补齐 `docs/INSTALL.md` VS Code 章节与原生配置格式。 | 严禁把 `canonical` 放宽成允许外部 stylesheet/script；npm 打包冒烟测试须校验 tarball 含 `0` 条相对 `docs/` 路径且无 `README.zh-CN.md`；Wave 1 不单发 `v1.6.1`。 |
| **Wave 2**<br>防漂移工程棘轮与 CLI 修复<br>（`0.5–1d` · 汇入 `v1.7.0`） | `benchmarks/claims-ssot.json`（新建）、`docs/assets/hero-*.svg`、`docs/site/assets/hero-*.svg`、`tests/tooling/{docs-claims,showcase-site}.test.mjs`、`scripts/pack-npm-bundle.mjs`、`packages/cli/src/{dispatcher.ts,commands/{init,doctor,audits,mcp-config}.ts}`、`packages/mcp-server/src/server.ts` | ① 新建 `benchmarks/claims-ssot.json` 记录当前版本、Linux CI 与 Windows 分列实测 SLA（补跑 `v1.6.x` Windows SLA 或明标 `v1.5.0` 基线）、`EXT-003` 样本量与 dogfood 快照；② 同步 4 份 `hero-*.svg` 永久移除 `vX.Y.Z` 与易变毫秒小数并清除 `docs/assets/` 残留 `#7E786C`/`#7A7467`；③ 扩展 `docs-claims.test.mjs` / `showcase-site.test.mjs` 机测：SSOT 数值一致、全仓 SVG 禁现 `v\d+\.\d+\.\d+` 与低对比旧色；④ 修复 CLI：`pack-npm-bundle.mjs` 解析任意位置的 `mcp`/`init-assets`（修 `I-07` 参数反序）+ 顶部纯语法 Node `< 22.5` 预检；`dispatcher.ts` 支持 `<subcommand> --help`；`mcp-config` 人类输出附带 `config_path_hint` 与 `deeplink`；`attachStdio` 监听 `stdin` `end`/`close` 排空队列后调 `this.close()`；⑤ 根治 `total_docs: 13 -> 33` 跳变：`init` 同步投影启用 Kit 或在 `init`/`doctor` 统一区分 `user_docs` / `kit_docs` 并保持幂等一致。 | 保证 `mcp-presets.js` 与 `pcos mcp-config --json` 的 112 组 1:1 矩阵测试零破坏；`total_docs` 修复须覆盖 `init → doctor → search → doctor` 全序列幂等单测；Wave 2 不单发 `v1.6.1`。 |
| **Wave 3**<br>架构 C 统一叙事与极客透明包<br>（`0.5d` · `v1.7.0`） | `README.md`、`README.zh-CN.md`、`docs/site/{index.html,i18n-data.js,styles.css,app.js}`、`docs/COMPARISONS.md`、`benchmarks/README.md`、`CONTRIBUTING.md`、`package.json` | ① 按 `DEC-2` 架构 C 统一全渠道叙事：主句锁定“跨 7 款 AI 工具的纯 Markdown 防腐烂记忆层（终结 `CLAUDE.md` 膨胀）”，对外标题全面收敛为 `PalaceKernel`（去 `PCOS` 标题）；② 将 **`PostToolUseFailure` 12 ms 报错自召回** 与 **Ring 0–3 雇主隔离 + 7 步净空离职** 提升至 README 与门户核心主表；③ “极客透明包”：主标题永久撤掉 `18×/24.3×` 自比倍数；明确 `EXT-003` 样本量（`n=12` OOV 等）+ 2.5s 复现命令；`COMPARISONS.md` 给竞品延迟加“估算，非实测”声明；README 内置精简版“When NOT to Use”“Why Only 5 Tools?”与 2 行“Not MemPalace”边界；④ 门户全清 15+ 处未译英文、本地化 `<title>` 与 SVG `<text>`、改写“建筑专著/会计账册/索书表”、第 06 节统一 `npx -y palacekernel ... --palace`、Hook 面板标注仅适用 Antigravity、统一“7 个宿主 + 通用 stdio”及 `648t` vs 单次调用分量注释、修复 390px 表格自适应与 `>= 11px` 最小字号，并加 `showcase-site.test.mjs` 全量防漏译门禁。 | 遵循 `DEC-4` README 字节预算上限；所有中英译文经母语感校对，严守 §3.2 能力红线。 |
| **Wave 4**<br>60 秒 Aha 产品微创新与故事化演示<br>（`1–1.5d` · `v1.7.0`） | `packages/cli/src/commands/demo.ts`（新建）、`packages/cli/src/dispatcher.ts`、`packages/cli/src/commands/init.ts`、`docs/03-UX-INTERACTION.md`、`tests/tooling/docs-claims.test.mjs`、`docs/site/{index.html,app.js,i18n-data.js}`、`examples/sample-palace/`（新建）、`docs/assets/` | ① 新增第 17 个 CLI 子命令 **`pcos demo [--keep <dir>]`**：零污染 `os.tmpdir()` 内 `<5 s` 实跑 4 幕内核真执行（① 渐进检索 `<5 ms` → ② 改写样例 TS 签名触发 AST `FRESH → STALE` → ③ 模拟报错触发 `PostToolUseFailure` `~12 ms` 自召回 → ④ Gatekeeper 拦截合成假密钥）并打印下一步 `mcp-config` 引导；② `init` 支持 `--starter` 写入 1 篇双语起步卡（解决 `search --level L0` 空 `ring-0` 问题）并打印 3 行“让你的 AI 写入第一条记忆”提示词；③ 门户 `PLATE I` 升级为 Strict CSP 零依赖 **4 幕交互演练沙盒**（Cross-Host / AST Drift / Failure Recall / Gate & Exit）；④ 新增可读样例目录 `examples/sample-palace/`（不入 npm 包）；⑤ 录制去版本号的 **25 秒真实跨会话故事演示**（GIF 替换 README 旧 10s 图，1080p MP4 挂 Release 与 X）。 | 同步更新 `docs/03-UX-INTERACTION.md §5.1` 与 `docs-claims.test.mjs` 子命令计数（`16 → 17`）；`demo.ts` 严格 `<= 400` 行且 `0` 新 DAG 边；`examples/sample-palace/` 通过 `pre-push-guard` 零隐私扫描且不入 npm tarball。 |
| **Wave 5**<br>种子验证与 Wave 2 破圈前置<br>（`1d` 工程 + 2–4 周节奏） | `packages/cli/src/commands/{init,doctor-issue-report}.ts`、`docs/site/{index.html,i18n-data.js}`、`ROADMAP.md` | ① 工程前置：修净 `--profile obsidian` 首跑 `doctor` 假性 WARN（在 `doctor-issue-report.ts` 区分 `pending_first_open` 信息提示与配置缺损，或按 `[obsidian-runtime-graph-gitignored]` 写入最小无害配置），并在门户新增 `/#obsidian-claude-desktop` 独立承接区（前置明示 Node 22.5 + 2 分钟配置 + PDF/脚本冷资产样例卡）；② 增长节奏：Stage 0（5–10 位 AI 编程种子用户实测，攒真实 Closed Issues 与 ≥15 Star）→ Stage 1 Wave 1（Show HN / X / Reddit / V2EX / Linux.do / 掘金，承接页为 GitHub README + 门户沙盒）→ Stage 2 Wave 2（Obsidian Forum / `r/ObsidianMD` / B站实操视频 / 即刻，**仅承接至 `/#obsidian-claude-desktop` 专页，绝不向纯小白推终端工具**）。 | Wave 2 公开推广必须以 `npx palacekernel init --profile obsidian && doctor` 零 WARN 与 Wave 1 安装摩擦清零为硬性 Go/No-Go 门禁。 |

---

## 5. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :---: | :--- | :--- |
| Step 0 (核查、红队头脑风暴与 `PLAN-0012` 立项草案) | `2026-12-31 21:08` | `2026-12-31 21:30` | `84e28dd` | `feat(multi)` | 完成 3 路独立核查与战略红队评审，起草 `PLAN-0012` 并在拍板 `DEC-1`–`DEC-4` 后随 Wave 1 入库 |
| Wave 1 (渠道止血、仓库更名与发布修补 · 汇入 `v1.7.0`) | `2027-01-01 18:25` | `2027-01-01 18:46` | `84e28dd` | `feat(multi)` (Tier 2) | 完成 GitHub 仓更名 `damonless/palacekernel`、About 官网/描述/Topics 与线上 `v1.6.0` Release 正文修补+42s MP4 挂载；拆分 `scripts/markdown-links.mjs`（`113L`）实现 npm 纯英文 README 绝对链接重写（`pack-npm-bundle.mjs` `332L`）与 `render-release-notes.mjs`（`125L`）；生成无版本号 `1200×630` `og-card.png`（`166.8 KiB`）并补齐 `canonical`/OG/Twitter 与 `INSTALL.md` VS Code/Codex 说明；全仓测试 `371/374`（`0` fail）、Tooling `31/31`、`check:limits` `0/0`、`pre-push-guard` `516` OK，独立两轮红队复审 `PASS` |
| Wave 2 (防漂移棘轮与 CLI 修复 · 汇入 `v1.7.0`) | `2027-01-01 18:54` | `2027-01-01 19:16` | `26ff67b` | `feat(multi)` (Tier 2) | 新建 `benchmarks/claims-ssot.json`，将 4 份 `hero-*.svg` 彻底去版本号/去易变小数/清低对比旧色并双向字节对齐，全仓 6 份公开文档对齐至 `v1.6.0` Linux CI（`1.61 ms` / `648t` / `24.3×`）与 `v1.5.0` Windows 基线并由 `docs-claims.test.mjs` 机测锁定；修复 `init → doctor → search → doctor` 文档计数 `13 → 33` 跳变并拆分 `palace_docs`/`kit_docs`，补齐全 16 子命令专属 `--help`/`help <subcmd>` 与 `PURE_BOOL_FLAGS` 防误写盘、纯语法 Node `>= 22.5.0` 预检、`mcp-config` 交互终端/`--hints` 路径与深链提示、单包 bin 反序参数路由与 `isTTY` 透传，及 `@pcos/mcp-server` `attachStdio` 关闭竞态防护与 EOF `stdout` 排空关库；全仓 `typecheck`、`npm test`、复修 89/89、`check:limits` 0/0、`pre-push-guard` 519 文件 OK，独立两轮红队复审 `PASS` |
| Wave 3 (`v1.7.0` 架构 C 统一叙事与极客透明包) | `2027-01-01 20:12` | `2027-01-01 20:33` | `293f269` | `feat(multi)` (Tier 2) | 按 `DEC-1`–`DEC-4` 统一 `PalaceKernel` 架构 C 对外叙事（双语 README 合计 `13,411 B <= 14,000 B`、`CONTRIBUTING.md`、`benchmarks/README.md`、`docs/COMPARISONS.md`、`package.json` 保持 `1.6.0`）；主表提升 `PostToolUseFailure` ~12 ms 报错自召回与 Ring 0–3 雇主隔离 7 步净空退场，全渠道清零 `24.3×/18×/8.4×` 自比倍率并按 `Linux CI`/`Windows P95` 分列实测，补齐 `EXT-003` 样本量（`99` 篇：`n=12/10/8/5`）与 `< 2.5 s` 复现命令、竞品延迟“估算（非实测）”声明及诚实边界/Why 5 Tools/Not MemPalace；门户实现 100% `data-i18n`（含 `<title>` 与 Recall SVG `<text>`）、清零生硬直译、第 05 节 `Generic stdio`/Antigravity Hook 作用域隔离、第 06 节全量 `npx -y palacekernel ... --palace`、全站字号 `>= 11px` 与 `390px` 零横滚堆叠卡片表；双端门禁新增动态 SSOT 与防漏译/防 `<11px`/防裸 `pcos` 棘轮；本地全量测试 `383/386`（`0` fail）、`check:limits` `0/0`、`pre-push-guard` `519` OK、`pack-npm-bundle --smoke-test` `438.4 KB` PASS、实机浏览器 `1440×900`/`390×844`/`375×812` `8/8 PASS` 及独立红队二轮终审 `PASS`（7/7 项 Round 1 缺陷闭环） |
| Wave 4 (`v1.7.0` 60 秒 Aha 与 4 幕沙盒) | `2027-01-01 23:29` | `2027-01-02 02:21` | `ba66800` | `feat(multi)` (Tier 2) | 新增第 17 子命令 `pcos demo [--keep [dir]]`（`demo.ts` `399L`，零新增 DAG 边，约 `235 ms` 实跑 4 幕真实微内核并在默认模式下零残留清理，`--keep` 用 `lstatSync` 失败关闭拦截文件/非空目录/悬空软链，运行时拼接假密钥触发 `PCOS_ERR_CONFIDENTIALITY_BLOCK` 且 `file_written=false`）；扩展 `init --starter` 按 `owner_root_rel_path` 幂等写入双语起步卡 `80-Domains/starter-welcome-memory.md` 与 3 行首记忆提示词（同步 `03-UX-INTERACTION.md` §5.1 与 `docs-claims.test.mjs` 17 子命令对齐）；新增 7 份 100% 脱敏 Core 6 合规 `examples/sample-palace/`（`0 bytes` npm `.tgz` 增量）；门户 `PLATE I` 升级为 Strict CSP 零依赖 4 幕交互沙盒（`Cross-Host`/`AST Drift`/`Failure Recall`/`Gate & Exit`，拆出 `sandbox.js` `207L` + `i18n-sandbox.js` `113L` 保持全部 JS `<= 311L`、面板作用域防样式泄露、`>= 11px` 与 100% 双语）；替换无版本号 25 秒 5 拍演示动图 `docs/assets/palacekernel-demo-25s.gif`（`772.9 KB`，较旧 10s 图净减 `614 KB`；1080p60 MP4 就绪于外部渲染仓）并更新双语 README（合计 `13,709 B <= 14,000 B`）；本地 `build`/`typecheck`/`npm test` `387/390`（`0` fail）/`check:limits` `0/0`/`pre-push-guard` `530` OK/`pack-npm-bundle --smoke-test` `444.4 KB` PASS、实机浏览器 `1440×900` & `390×844` `6/6 PASS` 及独立只读红队二轮终审 `PASS`（9/9 Round 1 缺陷闭环） |
| Wave 5 (Obsidian `--profile obsidian` 零 WARN 与门户 `/#obsidian-claude-desktop` 承接闭环) | `2027-01-02 02:40` | `2027-01-02 03:00` | `8754072` | `feat(multi)` (Tier 2) | 拆分 `packages/cli/src/commands/doctor-optional-layers.ts`（`84L`，同步将 `doctor-issue-report.ts` 降至 `358L`），引入 `OptionalLayerStatus` `'pending_first_open'` 区分未首次用 Obsidian 打开与真实目录冲突/损链，使 `init --profile obsidian [--starter]` 后执行 `doctor`（人类/`--json`/`--issue-report`）零 WARN、零 `.obsidian/` 文件生成并保持 `.obsidian/graph.json` 忽略规则；门户新增 Strict CSP 独立分区 `#obsidian-claude-desktop`（`i18n-obsidian.js` `63L`，全部 JS `<= 336L`），前置明示 `Node.js >= 22.5`、约 2 分钟配置与无内置 GUI，含 3 步 `npx -y palacekernel` 流程、带焦点迁移与同 Hash 重滚的 `#jump-claude-desktop-btn`、`50-Research/` + `60-Media/` SHA-256 冷资产卡片样例与 4 项非代码能力边界；补齐双端回归单测（`profile-and-issue-report.test.ts` + `showcase-site.test.mjs` 9/9）；全仓 `build`/`typecheck`/`npm test` `388/391`（`0` fail）/`check:limits` `0/0`/`pre-push-guard` `532` OK/`pack-npm-bundle --smoke-test` `444.8 KB` PASS、实机浏览器 `1120/1280/1366/1440px` & `390×844` 双语双主题验收通过，独立只读红队两轮复审（闭环 5/5 项 `M1`–`M3`/`L1`–`L2`）签字 **`VERDICT: PASS`**；远端三系统 CI Run `53184636387` **6/6 PASS**，Pages Run `53184636404` 绿灯上线 |
| Release `v1.7.0` (18 处版本锁步、归档与统一发版) | `2027-01-02 03:06` | `2027-01-02 03:08` | `1df88ff` | `chore(multi)` (Tier 2) | 完成 18 处 `[monorepo-version-lockstep]` 与 `benchmarks/claims-ssot.json` `release_version` 锁步升至 `1.7.0`，发布脱敏 [`RELEASE-v1.7.0.md`](../releases/RELEASE-v1.7.0.md)、归档 `PLAN-0012`、晋升 `ROADMAP.md` Band 1 并同步 `README*.md`（`13,709 B <= 14,000 B`）/`docs/INSTALL.md`/`docs/site/index.html` 版本徽章 |

---

## 6. 全量验证标准与验收门禁（Verification Gates · `AC-29` ~ `AC-33`）

- **`AC-29`（npm 与 Release 零断链交付）**：`pack-npm-bundle.mjs --smoke-test` 确认 tarball 仅含英文 `README.md`、`0` 条相对图片/文档路径、`docs/site/` 与 `examples/` 增量 **`0 bytes`**；`render-release-notes.mjs` 输出 `0` 条 `../` 链接且线上 Release HTTP 状态全 `200`；门户具备有效 OG/Twitter/`canonical` 且 `showcase-site.test.mjs` Strict CSP 全绿。
- **`AC-30`（防漂移工程棘轮闭环）**：`benchmarks/claims-ssot.json` 与 `README*.md`、`docs/site/index.html`、`docs/COMPARISONS.md`、`benchmarks/README.md`、`docs/INSTALL.md` 数值 100% 机测对齐；全仓 `docs/**/assets/*.svg` 含 `0` 处 `v\d+\.\d+\.\d+` 与 `0` 处禁用低对比旧色；门户中文模式 `0` 未译可见文本、`<title>` 随语言切换。
- **`AC-31`（CLI 健壮性与文档计数幂等）**：`palacekernel --palace <dir> mcp` 正常启动；子命令 `--help` 返回对应帮助；Node `< 22.5` 模拟校验打印可读升级指引并退出非零；`mcp-config` 人类输出含路径提示与深链；`attachStdio` 收到 `stdin` `end`/`close` 后触发 `server.close()` 优雅退出；`init → doctor → search → doctor` 全序列 `total_docs` 严格幂等无 `13 → 33` 跳变。
- **`AC-32`（60 秒 Aha 体验闭环）**：`npx -y palacekernel demo` 在 Windows / Linux / macOS 三系统 CI 均于 **`< 5 s`** 内跑通 4 幕真实内核操作且临时目录零残留；`init --starter` 后立即执行 `search --level L0` 命中 `ring-0` 起步卡；门户 4 幕交互沙盒经实机 `1440×900` 与 `390×844` 双主题双语核验，零报错、零横向溢出、最小字号 `>= 11px`。
- **`AC-33`（Wave 2 破圈前置零误报）**：`npx -y palacekernel init --profile obsidian && doctor` 返回 `0 WARN`；`/docs/site/#obsidian-claude-desktop` 清晰明示前置条件并无夸大能力宣称。
- **既有全仓基线零退化**：`npm.cmd run build`、`npm.cmd run typecheck`、`npm.cmd test`、`npm.cmd run check:limits`（11 包 29 边 DAG + 600 行上限）、`node scripts/pre-push-guard.mjs --include-untracked`、`npm.cmd run check:commits` 与三系统远端 CI 全部绿灯。

---

## 7. 回滚预案（Rollback Plan）

- **代码与门户回滚**：Wave 1–5 均按独立原子 Commit 合入，任一波次可独立 `git revert <wave_sha>` 回退至基线 `0cfbe7a`（`v1.6.0`）；删除 `pcos demo`、门户 4 幕沙盒或 `benchmarks/claims-ssot.json` 不影响微内核数据格式与现有 5 工具 Meta-MCP 协议。
- **npm 与 Release 回滚**：若 `v1.7.0` 发现回归，可通过 `npm dist-tag add palacekernel@1.6.0 latest` 秒级切回分发指针，并在 GitHub Release 编辑回退说明。
- **仓库更名回滚（若执行 `DEC-1` 方案 1）**：趁 `1 Star` 阶段执行且所有引用由 `docs-claims.test.mjs` 机测扫描；如需撤销，GitHub 原仓名自动 301 重定向保留期内可单步还原。
