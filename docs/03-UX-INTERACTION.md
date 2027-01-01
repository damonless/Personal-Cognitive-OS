---
id: pcos-doc-03-ux-interaction
type: ux-spec
title: Personal Cognitive OS（PCOS）用户交互与体验设计规范
status: active
updated: 2026-12-30
summary: 冻结人类工作台（Obsidian 单仓多环兄弟根/CLI）与 AI 交互面（Meta-MCP/Librarian/reflect_brief 周回顾/ring2_weave_hint/5 态演化/偏好回执）完整交互契约。
tags:
  - ux
  - interaction
  - obsidian
  - librarian
  - cli
  - mcp
  - s3-frozen
visibility: personal
editable: human-owned
---

# 03 — 用户交互与体验设计规范

> **文档状态**：`Phase 1 已冻结（v1.2 · 2026-12-27 · 对齐 PRD v1.4、ADR-0001 & ADR-0002）`
> **上游基线**：[`00-USER-PROFILE-AND-PREFERENCES.md`](00-USER-PROFILE-AND-PREFERENCES.md)、[`01-PRD.md`](01-PRD.md)（v1.4 Frozen）、[`02-ARCHITECTURE.md`](02-ARCHITECTURE.md)、[`adr/ADR-0001-single-repo-multi-ring.md`](adr/ADR-0001-single-repo-multi-ring.md)、[`adr/ADR-0002-orthogonal-rings-and-essence-distillation.md`](adr/ADR-0002-orthogonal-rings-and-essence-distillation.md)、[`plans/PLAN-0004-single-repo-multi-ring.md`](plans/PLAN-0004-single-repo-multi-ring.md)

---

## 1. 交互设计核心原则（已锁定边界）

1. **拒绝自造重型 WebUI（Q10-A）**：人类读写工作台全面复用 **Obsidian 原生生态**；Phase 1–2 零自建 Web UI，彻底废弃 EvoKernel 约 9,100 行字符串 SPA 与表单式 Profile Studio。
2. **人类零摩擦写入与 Auto-Hydration**：人类在 Obsidian 中手写无 Frontmatter 笔记永不拒索，索引器读时自动补全虚拟元数据（默认 `editable: human-owned`）；主动投喂外部资料走 **4 行编目单 + 1 行确认**（或 `--auto`，H2-A）。
3. **AI 渐进披露控 Token**：AI 严格沿 `L0（≤500 tokens）→ L1（≤2,000 tokens）→ L2（≤1,500 tokens）` 按需切片下钻，严禁向会话上下文倾倒全文或原始大载荷。
4. **偏好自然捕获 + 即时生效 + 1 秒撤销（Q4-A / H4-A）**：明确偏好指令即时写入 `10-Self/` 并经 `HostAdapter` 同步宿主（Phase 2 Antigravity，Phase 3 多宿主），回复附 **1 行回执 + 1 秒撤销**；模糊推测先问后写；冲突时触发 **三选一裁决**。
5. **显式 dry-run 与 100% 可逆**：批量晋升、迁移、退役或宿主镜像前必先输出 dry-run 摘要并建立 `.pcos/telemetry.db` 写前快照；任何软删统一进入 `.pcos/trash/`（保留 30 天）。

---

## 2. 人类工作台交互：Obsidian 视图与日常心流

### 2.1 单仓多环互斥兄弟根与 13 个可见宫区节奏

宫殿根目录 [`../palace-template/palace.yaml`](../palace-template/palace.yaml) 支持两种物理布局，`.pcos/` 与 `.obsidian/` 隐藏运行态文件，零知识文档进入点目录：
- **单仓多环互斥兄弟根模式（`ADR-0001`，推荐）**：设置 `owner_root_rel_path: "00-Personal"`，Ring 0 个人宫区（13 个可见目录）与 `20-Packs/<pack-id>/`（业务胶囊，含 `projects/`、`tools/`、`templates/`、`inbox/`、`archive/`）及可选 `10-Kits/` 互为平级兄弟目录；
- **经典扁平开源模式**：`owner_root_rel_path: ""`，13 个可见目录直接位于 `${PALACE_ROOT}` 根目录。

| 认知分组 | 可见宫区（`00-Personal/` 下） | Obsidian 浏览定位 | 默认读写属性 |
| :--- | :--- | :--- | :--- |
| **导航与缓冲** | `00-Atlas/`、`05-Inbox/` | 启动大厅、全景仪表盘与唯一隔离缓冲池（含 `05-Inbox/incoming/`） | `00` 人类+`generated` MOC；`05` 零摩擦写入 |
| **自我与探索** | `10-Self/`、`20-Exploration/` | 用户画像/偏好/原则与苏格拉底式发散证伪区 | `human-owned` 主导（偏好除外） |
| **跨项目视图** | `30-Product/`、`40-Architecture/` | 孵化期 PRD/公共架构 + 跨项目一级 Dataview MOC 总览 | 孵化期可写；立项后聚合至 `70-Projects/` |
| **调研与学习** | `50-Research/`、`60-Learning/` | 有时间盒的实证报告（含置信度）与费曼内化笔记 | 人类/AI 协同沉淀 |
| **工程与领域** | `70-Projects/`、`80-Domains/` | 单项目唯一物理枢纽（含 `PROJECT_STATE.md` / `memories/`）与常青参考卡 | `70` 项目内聚；`80` 经 Curator 审阅晋升 |
| **能力与归档** | `90-Capabilities/`、`95-Templates/`、`99-Archive/` | 个人规则/技能/微工具、Core 6 标准模板与只追加冷归档 | `90` 经 Gatekeeper；`99` 只追加不篡改 |

### 2.2 `00-Personal/00-Atlas/Home.md` 首页四宫格与单向链接不变量

`00-Personal/00-Atlas/Home.md`（经典模式为 `00-Atlas/Home.md`）作为 Obsidian **Bookmarks** 固定首屏入口，采用静态引导区 + 4 个 Dataview / Obsidian Bases 动态元数据查询块（零后台守护进程）。**单向链接不变量（One-Way Link Invariant）**：严禁从 `Ring 0`（`00-Personal/`）静态双链 `[[...]]` 指向 `Ring 2`（`20-Packs/<pack-id>/`），所有跨环聚合必须通过 Dataview/Bases 动态元数据查询完成：

```markdown
## 1. 活跃挂载与系统状态（Ring 0 ~ Ring 3）
> 运行 `pcos stats --json` 或由 Curator 周期刷新摘要；Ring 2 雇主包（如 `employer-kb`）仅以 `ro` / `gated-rw` 逻辑挂载。

## 2. 活跃项目活态枢纽（70-Projects）
```dataview
TABLE status, updated, summary AS "当前进展"
FROM "70-Projects"
WHERE file.name = "PROJECT_STATE" AND status != "archived"
SORT updated DESC
```

## 3. 收件箱待审积压（05-Inbox）
```dataview
TABLE type, updated, summary
FROM "05-Inbox"
WHERE status = "inbox"
SORT updated ASC
```

## 4. 近 7 天变更与衰变预警
```dataview
LIST summary
FROM ""
WHERE updated >= date(today) - dur(7 days) AND !startswith(file.folder, "99-Archive")
SORT updated DESC
LIMIT 15
```
```

### 2.3 跨项目一级 MOC / Dataview 视图（落地 Q1-A 防裂脑法则）

按 Q1-A 约定，立项后的单项目 PRD、Delta Spec 与 ADR 物理聚合在 `70-Projects/<slug>/`（或挂钩代码仓 `docs/`）；`30-Product/` 与 `40-Architecture/` 通过以下标准视图提供全局一级总览：

- **`30-Product/README.md`（产品总览视图）**：
  ```dataview
  TABLE status, updated, summary, file.folder AS "所属项目"
  FROM "30-Product" OR "70-Projects"
  WHERE type = "prd" OR type = "delta-spec"
  SORT updated DESC
  ```
- **`40-Architecture/README.md`（架构与 ADR 总览视图）**：
  ```dataview
  TABLE status, caused_by, supersedes, updated, file.folder AS "所属项目"
  FROM "40-Architecture" OR "70-Projects"
  WHERE type = "adr"
  SORT updated DESC
  ```

### 2.4 Templater `folder_templates` 流、`apply-obsidian-preset.mjs` 与每周 5 分钟仪式

1. **预设一键同步（`apply-obsidian-preset.mjs`）**：读取 `palace.yaml` 的 `owner_root_rel_path` 与 `mounts[]`，幂等生成 `.obsidian/` 的 Bookmarks（置顶 `00-Personal/00-Atlas/Home.md`）、忽略目录及 Templater `folder_templates` 映射。
2. **Templater 分层触发流**：
   - 个人 `Alt+N`：调用 `00-Personal/95-Templates/`（经典模式为 `95-Templates/`）对应模板，自动填入 Core 6（`id` ULID、`type`、`status: draft`、`updated`、`summary` 占位、`editable: human-owned`）；
   - 业务 Pack 自动匹配：在 `20-Packs/<pack-id>/` 下新建笔记时，通过 Templater `folder_templates` 自动应用 `20-Packs/<pack-id>/templates/` 专属模板（预填 `visibility: employer` 与对应字段）。
3. **无头手写直通**：用户直接 `Ctrl+N` 粘贴草稿时零阻塞，索引器经 Auto-Hydration 自动赋予 `status: inbox` 与首段摘要。
4. **每周 5 分钟周回顾飞轮 SOP**：① 调用 `pcos_curate(action="reflect_brief")` 或 `pcos curate reflect_brief [--target-mount <id>]` 获取只读 `<1,500t` 反思简报（汇总未编织 Ring 3 聚类、检索盲区与漂移项）；② 处理 `05-Inbox/` 待审卡片（`Approve / Edit / Merge / Reject`）；③ 审阅 `>180 天` 衰变清单（支持 `decay_mode: activity | recall_only` 与 `--grace-days <n>` 默认 14 天，`Keep / Retire / Downgrade`）；④ 执行 `pcos doctor` 确认零断链、零 `cross_ring_dependency` 越界静态链与零过期代码锚点。

---

## 3. AI 交互协议与有环认知工作流剧本

### 3.1 模糊探索剧本（`20-Exploration/`）

- **触发条件**：用户表达开放式念头、成功标准缺失或目标边界模糊。
- **强制护栏**：在核心制约未收敛前，AI **严禁直接输出代码或详细技术方案**；每轮仅提 2–4 个高信息增益反证问题，暴露隐含假设与失败模式。
- **结构化沉淀**：每轮将收敛共识与已证伪思路写入 `20-Exploration/<slug>.md`。
- **退出三选一**：① 问题收敛 → 生成 Problem Brief 转 **场景 B**；② 存在关键未知项 → 派生时间盒任务转 **场景 C1（`50-Research/`）**；③ 构想被证伪 → 标注证伪原因归入 `99-Archive/`。

### 3.2 产品设计 ⇄ 技术选型有环回流剧本（`30-Product/` ⇄ `40-Architecture/`）

| 分支 | 开场强制前置动作 | 交付格式约束 | 严禁越界行为 |
| :--- | :--- | :--- | :--- |
| **Greenfield（新项目）** | 读取 `10-Self/` 偏好 + 上游 `20-Exploration/` / `50-Research/` | 完整 PRD：Explicit Non-Goals、场景与 SLA、编号决策锚点 | 严禁跳过 Non-Goals 直接堆功能清单 |
| **Brownfield（旧仓新需求）** | **强制先读** `PROJECT_STATE.md` + `git-context.mjs --brief` + 目标模块源码与 ADR | **Delta Spec**：现状根因、仅增量契约、最小影响半径、存量缺陷三级分流 | 严禁盲猜现状；严禁借新需求顺手重构无关代码 |

**技术证伪需求时的反向回流提案（Reverse-Flow Proposal）模板**：

当 `40-Architecture/` 原型或物理约束（如 Windows 禁跨根软链、DSP 16-bit 字长限制）证伪上游 PRD 假设时，AI 必须中止下游编码并呈报以下标准结构：

```markdown
> **触发反向回流**：[PRD 条款锚点 `<prd-id>#<anchor>`] 与物理/架构实证冲突
- **实证硬伤**：<实测数据或平台限制说明>
- **关联 ADR**：`adr/<NNNN>-<slug>.md`（Frontmatter 已写入 `caused_by: ["<prd-id>#<anchor>"]`）
- **决策二选一对比**：
  | 选项 | 需求边界调整 | 工程成本与风险 |
  | :--- | :--- | :--- |
  | 方案 A（推荐） | <降级或收窄产品假设> | <低成本/零兼容风险> |
  | 方案 B | <维持原需求> | <高工程代价或性能回退> |
- **确认后动作**：同步修订 PRD 条款，并提交携带 `Decision:` / `Supersedes:` 的 Tier 2 Commit。
```

### 3.3 跨会话 O(1) 冷启动 3 句式接续契约

新会话启动或切换 AI 模型时，宿主读取 `PROJECT_STATE.md` + `git-context.mjs --brief` + `pcos_search(level="L0")`，并在开场严格以 3 句话汇报：
1. **当前基准**：所处 Phase/Stage、已完成里程碑与最近 Tag；
2. **约束与阻塞**：活跃硬不变量、最新 `Supersedes` 决策及未解阻塞点；
3. **第一步动作**：本轮唯一建议执行的具体动作与验收标准。

### 3.4 深度调研（C1）、系统学习（C2）与新仓 Bootstrap（C3）交互矩阵

| 工作流 | 触发入口 | 强制交互节拍 | 唯一落盘归属 |
| :--- | :--- | :--- | :--- |
| **C1 深度调研** | 调研命题 + 时间盒 | 区分一手实证与二手资料 → 核心结论标置信度（`HIGH/MID/LOW/UNKNOWN`）→ 列明反例与失效边界 | `50-Research/`（常青结论提炼入 `80-Domains/`） |
| **C2 系统学习** | 新领域或著作 | 绘制概念依赖 DAG → 费曼输出重写 → 设计边界反例自测真懂 | `60-Learning/`（内化模型入 `80-Domains/` / `10-Self/`） |
| **C3 新仓 Bootstrap** | `pcos bootstrap --mount <id>` | ① 识别项目绑定 Ring 1 Kit 与目标挂载卷（写入 `repo_ids`） → ② 生成 `.agents/PROFILE.md` → ③ 实体镜像 + `--check` → ④ 建 `projects/<slug>/PROJECT_STATE.md`（或 `70-Projects/<slug>/`） → ⑤ 装配 `.githooks/` | 目标仓 `.agents/` + 目标挂载 `projects/<slug>/` |

---

## 4. 双向沉淀、双脑 Librarian、5 态演化与门禁自修

### 4.1 对话偏好捕获：1 行回执、1 秒撤销与三选一冲突裁决（Q4-A / H4-A）

1. **明确指令即时写入与 Pack 偏好隔离**：识别中英文明确指令（“以后统一用…”、“不要再…”、“always prefer…”、“never use…”）：
   - **Ring 0 个人偏好**：立即写入 `10-Self/`、经 `HostAdapter` 更新全局宿主（Antigravity `GEMINI.md` 的 `<!-- PCOS-MANAGED-BEGIN --> ... <!-- PCOS-MANAGED-END -->` 托管块），并在回复末尾附 **1 行回执**：
     ```text
     ⚙️ 偏好已同步 [10-Self/<file>.md → Antigravity]：<偏好摘要>（撤销：回复“撤销偏好”或运行 pcos undo-pref <undo_id>）
     ```
   - **Pack 作用域偏好隔离（如 `pref-employer-tracker`）**：凡涉及 Ring 2/3 雇主或业务工作流的偏好，严格限定写入对应 Pack 挂载或仓级规则，**严禁同步进入全局宿主托管文件（如 `GEMINI.md`）或 Ring 0 `10-Self/`**。
2. **模糊推测先问后写**：语义存在歧义时（如“这里代码有点乱”），仅在末尾追加 1 句确认提问，绝不私自修改 `10-Self/`。
3. **1 秒撤销**：用户回复“撤销偏好”或执行 `pcos undo-pref [undo_id]`，内核读取 `.pcos/telemetry.db` `pref_history` 链表，在 **≤ 1 s** 内恢复 `10-Self/` 与宿主配置文件。
4. **偏好冲突三选一裁决（3-Way Prompt）**：当新偏好与既有偏好冲突（或涉及 Ring 0 所有者修改 `hard-invariant`）时，暂停写入并展示：
   ```text
   ⚠️ 偏好冲突检测：[既有规则 <doc_key>] 与新指令冲突
   - 既有：<old_statement>（policy_level: <level>）
   - 新增：<new_statement>
   请选择处理方式：[1] 覆盖旧偏好（自动记录 supersedes） [2] 保留旧偏好 [3] 拆分为带作用域条件的并存规则
   ```

### 4.2 双脑 Librarian 三入口与 4 行编目单契约（H1-A / H2-A）

- **入口 1（对话投喂）**：用户粘贴文本、URL 或本地路径；PDF/Office 由 Ring 1 Extractor（`pcos_run`）或原生多模态 `read_file` 提取。
- **入口 2（投递箱 `<5ms` 提示）**：用户将文件拖入 `05-Inbox/incoming/`，Antigravity `PreInvocation` hook 在会话开场顶部输出 1 行提示：`📥 检测到 05-Inbox/incoming/ 有 N 份待编目资料，回复“编目”或运行 pcos ingest 启动整理。`
- **入口 3（CLI 投喂）**：`pcos ingest <path>`（支持 `--zone <zone>`、`--rel-path <rel>`、`--project-slug <slug>` 精准落盘，以及 `--auto` 跳过确认直达上架，仍保留写前快照与 30 天回收站）。
- **Meta-MCP 路由（`pcos_propose`）**：支持显式指定 `target_rel_path` / `target_zone`，或传入 `repo_id` 由 `mount-routing.ts` 自动路由至对应业务 Pack 挂载卷。

**单篇人类投喂标准 4 行编目单（默认展示，1 行确认即可上架）**：

```text
📄 [编目单] 操作：create → 50-Research/mcu-x-hrtim-errata.md
🏷️ 元数据：type=research | visibility=employer | tags=[mcu-x, hrtim, errata] | asset_refs=[local://${ASSETS_ROOT}/datasheets/mcu-x-errata.pdf]
📝 摘要：汇总 MCU-X HRTIM 高精度定时器已知勘误与死区寄存器规避条件（≤120字）。
🔗 查重与双链：未命中重复卡（最高相似 0.42）| 建议 links=[legacy-kb:model-x-hrtim] — 回复 [Y] 确认上架 / [E] 修改目标或标签 / [N] 取消
```

- **多篇批量投喂**：改用紧凑 4 列 Markdown 表格（`序号 | 动作与目标路径 | type/tags/visibility | summary (≤60字)`），用户回复 `Y` 或 `Y 1,3; E 2->80-Domains/` 一次性完成批处理。
- **AI 自主提炼隔离**：AI 从对话中主动归纳的规则或常青知识不走直达通道，一律以 `status: inbox` 落盘 `05-Inbox/`。

### 4.3 5 态动态演化、Inbox 批量分诊与 180 天衰变审计

| 演化态 | 路由工具 | 必填前置条件 | 用户交互与可逆保障 |
| :--- | :--- | :--- | :--- |
| **`create`** | `pcos_propose` | SHA-256 去重 + Gatekeeper 全管线 | 新建前若命中高度相似卡，优先提示转为 `update` 或 `supersede` |
| **`update`** | `pcos_propose` | `expected_sha256` + `editable !== human-owned`（或人类确认） | 写前落盘 `write_snapshots`；冲突即返回当前磁盘 `sha256` 供人工对比 |
| **`supersede`** | `pcos_propose` | `expected_sha256` + `supersedes_id` | 事务性写入新卡 `supersedes` 并置旧卡为 `superseded`（检索自动降权至 `0.20`） |
| **`move`** | `pcos_curate` | `expected_sha256` + 目标宫区/挂载合法（跨挂载需显式传 `destination_mount`） | dry-run 展示受影响入站 `links` 重写清单（含跨环可见性校验），确认后原子移动并修链 |
| **`retire`** | `pcos_curate` | `expected_sha256` + `retire_mode (archive/trash)` | `archive` 移入 `99-Archive/`；`trash` 移入 `.pcos/trash/`（保留 30 天可 `restore`） |

- **Curator 批量分诊、`reflect_brief` 与 180 天衰变审计**：`pcos_curate(reflect_brief)` 返回只读 `<1,500t` 跨环反思简报（支持 `target_mount` 作用域收窄，子挂载视角自动脱敏零命中词）；`pcos_propose` 写入时非阻塞附带 `ring2_weave_hint` 告警（最多 2 条相关 Ring 2 原则双链建议）；`pcos_curate(inbox_triage)` 与 `pcos_curate(decay_audit)` 输出统一编号表，支持人类单行指令批处理：
  - Inbox 动作：`[A] Approve 晋升` / `[E] Edit 调整后晋升` / `[M] Merge 并入指定卡` / `[R] Reject 移入 30 天回收站`；
  - 180 天衰变动作：`decay_mode` 可选 `activity`（默认活动口径）或 `recall_only`（纯召回口径），`grace_days` 默认 `14` 天保护新卡；动作：`[K] Keep 续期` / `[R] Retire 归档或软删` / `[D] Downgrade 降为 draft`。

### 4.4 Gatekeeper 拦截与 AST `stale` 自修引导模板

所有拦截统一采用 **三段式反馈**（`错误码` → `命中定位` → `自修步骤`），禁止只抛晦涩异常栈：

| 触发场景 | 标准错误码 | 自修引导话术模板 |
| :--- | :--- | :--- |
| **Gate 1.5 伪抽象** | `PCOS_ERR_GATE_1_5_ABSTRACTION` | 通用规则区命中具体型号/符号 `<token>`：请改写为参数化模板，或将实例参数下沉至 `70-Projects/<slug>/`。 |
| **雇主保密越界** | `PCOS_ERR_CONFIDENTIALITY_BLOCK` | `visibility: employer` 禁止关联 `gdrive://` 或写入 `10-Self/`：请改用 `local://${ASSETS_ROOT}/`、`feishu://` 或移入 Ring 2/Ring 3。 |
| **乐观锁并发冲突** | `PCOS_ERR_CONFLICT_SHA256` | 目标文件已被外部修改（期望 `<exp>` ≠ 磁盘 `<actual>`）：请重新 `pcos_inspect` 获取最新正文与 `sha256` 后再合并。 |
| **Ring 2 只读/白名单** | `PCOS_ERR_MOUNT_READONLY` / `GATED_RW_DENIED` | 挂载卷处于 `ro` 或未命中 `write_whitelist`：请改存个人宫殿 `80-Domains/` 桥接卡，或在 `palace.yaml` 授权白名单。 |
| **硬不变量保护** | `PCOS_ERR_INVARIANT_OVERRIDE` | 低环禁止覆写 Ring 0 `hard-invariant`：请调高作用域条件，或由 Ring 0 所有者通过 `owner_invariant_override` 显式修订。 |
| **AST 代码锚点过期** | `stale`（`pcos_inspect` 告警） | 源码 `<file>#<symbol>` 签名哈希已漂移（期望 `<old>` ≠ 当前 `<new>`）：该记忆可能已失效，请核对最新源码后执行 `update` 或 `supersede`。 |

---

## 5. CLI（`pcos`）与 Windows PowerShell 终端交互契约

### 5.1 薄子命令集

| 子命令 | 核心职责 | 关键选项 |
| :--- | :--- | :--- |
| `pcos init` | 由 `palace-template/` 初始化 Ring 0 宫殿与 `.pcos/local.yaml` | `--dir <path>`、`--assets-root <path>`、`--profile <core\|obsidian\|full>`、`--starter` |
| `pcos mount` / `unmount` | 绑定仓内/外部 Ring 2 Pack，或执行 7 步零幽灵卸载 | `--id <mount>`、`--rel-path <dir>` / `--path <dir>`、`--mode ro\|gated-rw`、`--purge [--delete-files]` |
| `pcos bootstrap` | 执行 C3 新仓 5 步接入（`PROFILE` + 实体镜像 + Hooks + 挂载绑定） | `--repo <dir>`、`--kit <id>`、`--mount <id>` |
| `pcos ingest <path>` | Librarian CLI 入口：预提元信息并按路由触发编目 | `--zone <z>`、`--rel-path <r>`、`--project-slug <s>`、`--auto`、`--visibility <v>`、`--json` |
| `pcos index` / `search` / `inspect` | 本地增量/全量建库（`--rebuild`）、`L0/L1` 检索与 `L2` 切片 | `--rebuild`、`--ring`、`--type`、`--section`、`--json` |
| `pcos curate <action>` | 运行 `inbox-triage`、`decay-audit`、`anchor-audit`、`reflect-brief`、`restore` | `--dry-run`、`--apply`、`--decay-mode`、`--grace-days`、`--target-mount`、`--json` |
| `pcos doctor` / `stats` | 按挂载分组诊断（断链/孤儿/过期锚点/`cross_ring_dependency` 告警）、脱敏自检报告与遥测统计 | `--fix`、`--issue-report`、`--json` |
| `pcos undo-pref [id]` | 1 秒回滚最近一次或指定 `undo_id` 偏好写入与宿主同步 | `--json` |
| `pcos sync` / `sync-hosts` | 同步偏好至 `HostAdapter` 及执行 Ring 3 实体镜像（兼容别名 `sync-hosts`） | `--host <id>`、`--check`、`--json` |
| `pcos migrate` | 旧版知识库与宫殿结构平迁工具 | `--dry-run`、`--json` |
| `pcos mcp-config` | 生成 7 类宿主与通用 MCP 配置（JSON/TOML）、单行注册 CLI 及 Cursor/VS Code 原生深链 | `--host <id>`、`--palace <dir>`、`--mode npx\|source`、`--deeplink`、`--json` |
| `pcos demo` | 在隔离临时目录运行 4 幕真实微内核演示（检索、AST 漂移、失败召回、门禁拦密钥） | `--keep [dir]`、`--json` |

> **`v1.6.0` 零摩擦接入与自助排障交互契约（[`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) Wave 2 / [`ADR-0003`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) 已落地）**：
> - `pcos mcp-config`：支持 `--host <cursor|vscode|claude-code|claude-desktop|codex|windsurf|antigravity|generic> --palace <dir> [--mode npx|source] [--platform <win32|darwin|linux|posix>] [--deeplink] [--json]`，自动处理 Windows `cmd /c npx`、含空格路径分项 `args[]`、Codex TOML 及 Cursor/VS Code 原生一键安装深链（人类模式 `stdout` 纯净输出配置或深链以支持直接重定向）。
> - `pcos init --profile <core|obsidian|full>`：将本机选装档位持久化至 `.pcos/local.yaml`（缺省 `"core"`），后续 `pcos doctor` 自动按档位跳过未选装的可选生态层。
> - `pcos doctor --issue-report [--json]`：复用 `@pcos/gatekeeper` 规则集生成隐去本机绝对路径、用户名、主机名、私有挂载名与 `18+4` 密钥/PII 的标准化 Markdown 环境自检块，供用户一键复制粘贴至 GitHub Issue。
>
> **`v1.7.0` 60 秒 Aha 体验契约（[`PLAN-0012`](plans/PLAN-0012-launch-readiness-unified-narrative-and-aha-experience.md) Wave 4 已落地）**：
> - `pcos demo [--keep [dir]] [--json]` 与 `pcos init --starter`：`demo` 在临时目录执行 4 幕真实内核演示并默认自动清理（`--keep <dir>` 仅接受新目录或空目录）；`init --starter` 按 `owner_root_rel_path` 幂等写入双语欢迎卡片 `80-Domains/starter-welcome-memory.md` 并输出首条记忆提示。

### 5.2 双模输出契约与标准退出码

- **人类模式（默认）**：紧凑等宽表格（列宽自适应终端），状态前缀固定为 `[OK]` / `[WARN]` / `[BLOCK]` / `[DRIFT]`。
- **机器模式（`--json`）**：`stdout` 仅输出单行合法 JSON 信封，所有进度与调试日志强制走 `stderr`：
  ```json
  {
    "ok": true,
    "command": "pcos sync --check",
    "code": "OK",
    "data": { "checked": 12, "drifted": 0 },
    "meta": { "duration_ms": 18, "warnings": [] }
  }
  ```
- **确定性退出码**：`0` 成功｜`1` 未预期 I/O 或内部错误｜`2` 参数或 Schema 校验失败｜`3` Gatekeeper 门禁阻断｜`4` `expected_sha256` 冲突或 `--check` 镜像漂移｜`5` 微工具 `--self-test` 失败或沙盒超时。

### 5.3 Windows PowerShell 零报错体验护栏

1. **编码与路径**：CLI 启动自动按 UTF-8 无 BOM 读写标准流；对含空格路径（如 `Personal Cognitive OS`）统一自动加引号并规范化盘符大小写。
2. **执行策略绕过提示**：文档与诊断输出统一引导使用 `node ...` 或 `npm.cmd ...`，绝不假设用户开启了 `npm.ps1` 执行权限。
3. **Commit 安全交互**：涉及 `.githooks/` 提交流程时，明确提示使用 `git commit -F <msg-file>`，防止 PowerShell 引号转义破坏 Trailers。

---

## 6. Phase 3+ 独立只读可视化壳与零构建静态宣传门户边界（Q10-A / ADR-0003）

1. **运行态可视化壳边界（现役冻结）**：进入 Phase 3+ 后，若确有知识图谱拓扑、180 天衰变热力图或 AST 锚点批量审阅等纯文本不便观测的场景，仅允许在 **独立仓库或独立外部前端/Obsidian 插件** 中以只读方式接入 `pcos stats --json`、`pcos doctor --json` 或 `pcos_search`/`pcos_inspect`。**永久禁止**将任何 HTML 字符串模板、前端构建工具或浏览器运行时回流至 `packages/*` 微内核。
2. **零构建静态宣传门户契约（Target: `v1.6.0` · [`ADR-0003`](adr/ADR-0003-static-showcase-and-event-driven-host-hooks.md) / [`PLAN-0011`](plans/PLAN-0011-showcase-onboarding-and-governance-ratchet.md) Wave 4，已落地）**：面向 GitHub 访客的开源产品展示页严格隔离于 `docs/site/`（不打包入 `palacekernel` `.tgz`、零 npm 构建依赖、零 `.woff2` 字体二进制、内联严格 CSP 阻断外部 CDN），统一采用方案 B 暖纸墨印（Architectural Monograph：暗色 `#141311`–`#24221e` 火山墨与亮色 `#f7f5f0`–`#fdfcf9` 暖档案纸 Token、朱砂陶土方印强调色 `#d97757` / `#b85332`·`#a84828`）、`<head>` 无闪烁三态主题切换、`1440×900` 首屏不裁切核心 CTA 与 3 项 `tabular-nums` 实证指标、`PLATE I` AST 漂移交互图版、带实时路径输入的 7 宿主一键配置/深链精密控制台、专著索书表 `<details>` 渐进披露 CLI/FAQ，以及禁用 `filter: blur()` 闪烁并尊重 `prefers-reduced-motion: reduce` 的动效规范。
