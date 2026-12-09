# Cold Archive Assets Vault Template (`assets-template/`)

> **状态**：`Active (Phase 3A · E3-B)`
> **上游依据**：[`../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md`](../docs/10-SYSTEM-CONCEPT-AND-BLUEPRINT.md) §5 · [`../docs/plans/0001-ecosystem-workbench-master-plan.md`](../docs/plans/0001-ecosystem-workbench-master-plan.md#E3-B)
> **零真实原件红线**：本模板目录仅保存**纯文本骨架说明与契约样例**，严禁向本目录放入任何真实 PDF、Office、图片、波形、CAD 或压缩包文件（由 `scripts/pre-push-guard.mjs` 强制拦截）。

## 1. 部署定位与路径绑定

- 真实用户的**档案原件库（`${ASSETS_ROOT}`）**与记忆宫殿（`${PALACE_ROOT}`）采用**兄弟目录并列部署**，完全独立于记忆宫殿 Git 仓库之外；
- 在宫殿本机运行态配置 `.pcos/local.yaml` 中将 `bindings.ASSETS_ROOT` 指向本机原件库根目录；
- 宫殿 Markdown 笔记统一通过逻辑 URI `local://${ASSETS_ROOT}/<zone>/<immutable-filename>` 单向引用原件，跨设备迁移仅需重绑 `ASSETS_ROOT` 即可零断链恢复。

## 2. 标准 8 分区语义目录树

```text
${ASSETS_ROOT}/
├── manifest.yaml                  # 全局不可变原件台账（SHA-256、字节数、入库时间、关联宫殿卡片）
├── 00-Intake/                     # 待编目原始资料暂存区（唯一允许重命名与分诊的入口）
├── 10-Documents/                  # 行业规范、标准手册、白皮书、长篇 PDF 与 Office 文档
├── 20-Datasheets/                 # 器件规格书、芯片手册、应用笔记与勘误表
├── 30-Hardware-CAD/               # 原理图、PCB、结构图纸、封装库与定版 BOM 原件
├── 40-Deliverables-Releases/      # 定版交付物、评审报告、里程碑发布归档
├── 50-Lab-Waveforms/              # 实验室示波器波形、逻辑分析仪抓包与原始测试日志
├── 60-Media/                      # 高分辨率示意图、录屏、培训演示与音视频原件
└── 90-Archive/                    # 已被新版本替代的历史原件封存区（只追加不篡改）
```

## 3. 入库即锁定不可变制与排除边界

1. **入库即锁定（Immutable-on-Ingest）**：文件一旦通过编目加工台离开 `00-Intake/` 进入 `10~60` 目标分区，**严禁原地改名、编辑或覆盖**；
2. **版本演进链与 `90-Archive/` 边界**：修订版本必须以含新版本号的独立文件名入库，并在 `manifest.yaml` 中通过 `supersedes_asset_id` 指向旧原件；默认保持旧原件在原分区不动以保障历史 `local://` 引用零断链。`90-Archive/` 仅用于承接既有历史废弃冷归档，或经编目加工台原子执行退役迁移（同步更新 `manifest.yaml` `rel_path` 与全部 `palace_doc_ids` 引用后方可移入）；
3. **显式排除清单**：编译器安装包、IDE 安装程序、大型 SDK 镜像、可随时重新生成的构建中间产物与系统临时文件**严禁进入 `${ASSETS_ROOT}`**。

## 4. `manifest.yaml` 标准契约示例

```yaml
schema_version: 1
vault_id: my-personal-assets
immutability_policy: lock-on-ingest
hash_algorithm: sha256
entries:
  - asset_id: ast-2026-0001
    zone: 20-Datasheets
    rel_path: 20-Datasheets/example-controller-datasheet-rev1.2.pdf
    sha256: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef" # 示例占位摘要，入库时由工具按真实字节流计算
    bytes: 1843200
    ingested_at: "2026-12-08T12:00:00+08:00"
    source_origin: manual-intake
    palace_doc_ids:
      - ring0:example-controller-summary
    supersedes_asset_id: null
```

## 5. 幂等初始化与 SHA-256 校验

```bash
# 1. 预演或幂等初始化独立原件库（不会覆盖已有 manifest.yaml / .gitignore）
node scripts/init-assets-vault.mjs --target <path-to-assets-vault> [--vault-id <id>] [--dry-run]

# 2. 校验 8 分区目录与 manifest.yaml 全量条目字节数及 SHA-256 摘要
node scripts/init-assets-vault.mjs --target <path-to-assets-vault> --verify [--json]
```

初始化完成后，在宫殿本机运行态配置 `.pcos/local.yaml` 中绑定 `ASSETS_ROOT`：

```yaml
bindings:
  ASSETS_ROOT: <path-to-assets-vault>
```
