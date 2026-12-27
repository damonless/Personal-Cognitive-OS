---
id: pcos-plan-0010-palacekernel-npm-bundle-and-public-launch
type: plan
title: PCOS 推进计划书 · PLAN-0010：PalaceKernel 单包 npx 分发、私词外置脱钩与开源门面升级
status: closed
updated: 2026-12-27
summary: 在不破坏 11 包 5 层 29 边零依赖 DAG 与 5 工具 Meta-MCP 不变量的前提下，完成公开仓私词规则外置与全历史无痕脱钩、palacekernel 零依赖单包 npx 分发构建器、三系统 CI 矩阵与中英双语开源门面升级。
tags:
  - plan
  - packaging
  - governance
  - privacy
  - open-source
  - palacekernel
visibility: public
editable: human-owned
---

# PCOS 推进计划书 · PLAN-0010：PalaceKernel 单包 npx 分发、私词外置脱钩与开源门面升级（Target: `v1.5.0` Post-GA Storefront）

> **计划编号**：`PLAN-0010` · **文件命名**：`docs/plans/PLAN-0010-palacekernel-npm-bundle-and-public-launch.md` · **目标版本**：`v1.5.0`（门面与分发基建升级） · **状态**：`closed`
> **基线 Commit**：`2107025`（`v1.5.0`） · **立项时间**：`2026-12-27 23:15 +08:00` · **动工时间**：`2026-12-27 23:20 +08:00` · **完工时间**：`2026-12-27 23:58 +08:00`

---

## 1. 背景与问题清单（Why）

| 编号 | 现象与复现条件 | 根本原因（Root Cause） | 严重级别 | 影响范围 |
| :---: | :--- | :--- | :---: | :--- |
| `I-01` | 公开仓 `scripts/guard-patterns.mjs`、`scripts/pre-push-guard.mjs` 及套件测试向量采用字符串拆分拼接方式保存私有防回归词条；`.svg` 未纳入 `TEXT_EXTS` 文本扫描集合。 | 早期开源化阶段为防止明文自匹配，将私有词条拆分内联在源码与测试中，未与公开代码库彻底物理外置隔离。 | `P0` | `scripts/guard-patterns.mjs`、`scripts/pre-push-guard.mjs`、`tests/**` |
| `I-02` | 新用户首次体验需完整 `git clone`、`npm ci`、`npm run build` 后手动指定 `packages/*/dist` 路径；5 处静态资源定位固定依赖 monorepo 相对层级，且 Node 22 原生 `node:sqlite` 会在入口输出 `ExperimentalWarning` 噪声。 | 根 `package.json` 为 `private: true` 工作区清单，缺少零第三方依赖自包含单包（`palacekernel`）打包器、向上弹性资源定位与入口级实验警告静默封装。 | `P0` | `packages/contracts`、`packages/mcp-server`、`packages/cli`、`scripts/pack-npm-bundle.mjs` |
| `I-03` | GitHub Actions `test-matrix` 仅覆盖 `ubuntu-latest` 与 `windows-latest`，缺少 macOS 运行实证。 | `.github/workflows/ci.yml` 矩阵未纳入 `macos-latest`。 | `P1` | `.github/workflows/ci.yml` |
| `I-04` | 首页 `README.md` 缺少对外统一品牌 `PalaceKernel — Personal Cognitive OS`、中英双语切换、`v1.5.0` 量化检索与防幻觉优势对比、`npx -y palacekernel` 一键零克隆体验流及 GitHub Releases / Topics 门面配置。 | `README.md` 仍停留在 `v1.2.0` 内部架构图视角，尚未升级为面向全球开发者的开源产品门面，且缺少 `README.zh-CN.md`。 | `P1` | `README.md`、`README.zh-CN.md`、GitHub Storefront |

---

## 2. 架构定位、能力边界与 Non-Goals

- **严守架构不变量**：
  1. **11 包 5 层 29 边 DAG 零改动**：内部 `@pcos/*` 包名、`pcos` CLI 命令、5 个 `pcos_*` MCP 工具契约与 `damonless/Personal-Cognitive-OS` 仓库路径保持 100% 不变；`@pcos/cli`（Layer 4B）与 `@pcos/mcp-server`（Layer 4A）互不依赖，统一 `palacekernel` / `pcos` + `mcp` 子命令分发由打包层顶层薄入口承接。
  2. **零第三方运行时依赖 & 600 行红线**：新增打包脚本与资源定位器全部仅使用 Node `>= 22.5` 标准库，单文件严格 `<= 400` 物理行软目标（`<= 600` 硬上限）。
  3. **公开仓 100% 净空**：所有跟踪文件、测试向量、全历史 Commit / Tag 元数据与差异对象均保持零私有词条残留；本地机器与私有 CI 通过未跟踪 `~/.pcos/private-guard-words.json` 或环境变量加载专属词表。
- **Explicit Non-Goals（明确不做）**：
  - 不更改任何 JSON Schema、SQLite 表结构（`.pcos/palace.db` / `.pcos/telemetry.db`）或 5 工具 MCP 输入输出契约。
  - 本阶段（Step 1）仅负责母仓工程、单包构建验证与 GitHub 门面闭环；独立宣传视频/动图渲染工程（Step 2）不在本仓提交范围内。

---

## 3. 最小修复与变更方案（What & How）

| 项 | 目标文件 | 改动摘要 | 风险与兼容性评估 |
| :---: | :--- | :--- | :--- |
| `I-01` | `scripts/guard-patterns.mjs`、`scripts/pre-push-guard.mjs`、`tests/tooling/ecosystem-guards.test.mjs`、`tests/integration/ring1-kits-s16.test.ts` | 外置私有防回归规则至 `~/.pcos/private-guard-words.json` 及可选环境变量 `PCOS_PRIVATE_GUARD_WORDS_JSON` / `PCOS_PRIVATE_GUARD_WORDS_FILE`；`TEXT_EXTS` 补充 `.svg`；测试全部改用合成脱敏词条与注入配置校验。 | 公开 CI 零外部配置可独立通过；本机私有宫殿与母仓推送继续受本地词表强拦截保护。 |
| `I-02a` | `packages/contracts/src/validator.ts`、`packages/mcp-server/src/context.ts`、`packages/cli/src/commands/{index,bootstrap,init}.ts` | 将 5 处固定相对层级资源查找升级为 `PCOS_PACKAGE_ROOT` 优先 + 自 `import.meta.url` 向上有界探测（`schemas/`、`kits/`、`palace-template/`、`assets-template/`），并在 `pcos init` 时按需初始化原件库 8 宫区骨架。 | monorepo 源码/编译态与独立 npm 单包安装态双端 100% 兼容，既有 CLI 测试零破坏。 |
| `I-02b` | `packages/cli/src/bin.ts`、`packages/mcp-server/src/{cli-entry,stdio-runner,index}.ts`、`scripts/pack-npm-bundle.mjs`、`tests/tooling/npm-bundle.test.mjs` | 在 CLI/MCP 进程入口动态导入前静默 Node 22 `ExperimentalWarning: SQLite`（保留其余所有警告）；新增零依赖 `scripts/pack-npm-bundle.mjs` 生成自包含 `palacekernel` npm 单包（重写包内 `@pcos/*` 相对 ESM 导入，内置 `palacekernel` / `pcos` / `pcos-mcp` / `pcos-antigravity-hook` 可执行入口，支持 `npx -y palacekernel mcp --palace <dir>`），并在 `os.tmpdir()` 隔离目录完成 `npm pack` 全链路冒烟测试。 | 零 `node_modules` 嵌套依赖，兼容 `npx` / `npm i -g` / `pnpm dlx`；不触碰 11 包 DAG 边。 |
| `I-03` | `.github/workflows/ci.yml`、`packages/index-engine/src/lazy-sync.ts` | `test-matrix.strategy.matrix.os` 扩展为 `[ubuntu-latest, windows-latest, macos-latest]`；针对 macOS `libuv` `FSEvents` 150 ms 内核合并延迟与后台 `CFRunLoop` 启动窗口，在 `darwin` 平台对 `<= 64` 篇挂载补充亚毫秒级 `.md` stat 兜底探测（零非 `.md` 误写事务，保持 `< 5 ms` `SLA-2`）。 | 三大主流桌面与服务器 OS 全量跑通 328+ 自动化测试，不削弱既有 `25 ms` 增量同步断言。 |
| `I-04` | `README.md`、`README.zh-CN.md`、GitHub Releases / Metadata | 重写高转化英文主门面 `README.md`（`PalaceKernel — Personal Cognitive OS`）与对等中文版 `README.zh-CN.md`，补齐竞品对比、量化基准、`npx` 零克隆与源码双路径快速上手、修正 `uv run pcos-catalog` 及相对路径；清理 GitHub Releases 裸 YAML 头并更新仓库简介与 Topics。 | 纯文档与门面元数据升级，所有内部相对链接经脚本 100% 校验。 |

---

## 4. 执行日志与提交台账（Traceability Ledger）

| 阶段 | 动工时间 | 完工时间 | Commit SHA | Scope / Tier | 实测结果摘要 |
| :---: | :--- | :--- | :--- | :--- | :--- |
| Baseline (`U1-A1`) | `2026-12-27 23:20` | `2026-12-27 23:36` | `2107025` (`v1.5.0`) | 全历史拓扑脱钩重写 | 143 Commits + 9 Annotated Tags 切换为 GitHub noreply 身份，2,341 个可达对象零私词命中，`check:commits` 通过 |
| Step 1 | `2026-12-27 23:37` | `2026-12-27 23:39` | `0516160` | `docs(docs)` | 建档 `PLAN-0010` 并登记至 `docs/plans/README.md` 与 `docs/README.md` |
| Step 2 | `2026-12-27 23:40` | `2026-12-27 23:52` | `3178844` | `feat(multi)` | 私词规则外置 + `.svg` 扫描 + `palacekernel` 单包构建器（含 `_gitignore` 还原与 SQLite 实验警告静默）+ 5 处资源弹性定位 + `macos-latest` CI |
| Step 3 | `2026-12-27 23:53` | `2026-12-27 23:58` | `40b86f8` | `docs(docs)` | 重写英文主门面 `README.md` 并新增 `README.zh-CN.md`，回填 `PLAN-0010` 全量验证实证 |
| Step 4 | `2026-12-28 00:08` | `2026-12-28 00:22` | `bd61645`, `d728e5d` | `fix(tooling)` / `fix(index)` | 修复 Windows 冒烟测试 MCP 子进程 `close` 同步清理与 macOS `FSEvents` 150 ms 合并窗口 `<= 64` 篇挂载探测，远端 6-Job CI 全绿 |

---

## 5. 全量验证实证（Verification Record）

- `npm.cmd run build` & `npm.cmd run typecheck`: **PASS**（11 包 + 12 个测试 `tsconfig` 零错误）
- `npm.cmd test`: **PASS**（Batch 1 `247/247` + Batch 2 `81/84`，`3` 项环境门控跳过，合计 `328/331` 通过，`0` 失败）
- `node scripts/pack-npm-bundle.mjs --smoke-test`: **PASS**（`palacekernel@1.5.0` 单包 `412.2 KB`，仓库外 `os.tmpdir()` 独立安装通过 `init`、`init-assets --verify`、`doctor`、`bootstrap` 与 5 工具 `mcp` stdio JSON-RPC 握手，`.gitignore` 双端完整还原，`stderr` 零 `ExperimentalWarning` 噪声）
- `npm.cmd run check:limits` / `check:guard` / `check:commits`: **PASS**（`0 warnings, 0 blocks`；`478` 个文件公开仓模式与 `50` 组自测向量通过；`145+` 提交历史规范校验通过；`116` 个 Markdown 文件 `341` 条相对链接 `0` 断链）
- `npm.cmd run bench`: **PASS**（10,000 篇文档 `7/7` North Star SLA 通过：`SLA-1 8204.3 ms`、`SLA-2 P95=3.123 ms`、`SLA-3 P95=5.459 ms`、`SLA-4 P95=4.327 ms`、`SLA-5 647t`、`SLA-6 P95=298.23 ms / 7960c`、`SLA-7 P95=29.201 ms`；`EXT-003` 双语召回准确度 `4/4` 评估桶全绿）
- 远端 CI（`ubuntu-latest` × `windows-latest` × `macos-latest` + `governance-gate` + `typecheck` + `benchmark-gate`）: **6/6 PASS**（Run `52136583431`）

---

## 6. 回滚预案（Rollback Plan）

- **代码与历史回滚**：重写前完整 Git Bundle 已备份于本机仓库外 `~/.pcos/backups/`；`PLAN-0010` 增量提交可通过 `git revert` 独立回退至 `v1.5.0`（`2107025`）。
- **配置回滚**：`~/.pcos/private-guard-words.json` 为本机用户目录独立 JSON 文件，删除或通过环境变量覆盖即可切换词表策略，不影响任何宫殿数据或 SQLite 索引。
