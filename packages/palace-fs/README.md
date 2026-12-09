# `@pcos/palace-fs`

- **Pkg Layer**: Pkg Layer 1（仅依赖 `@pcos/contracts`）
- **Canonical Scope**: `palace`
- **职责**: 记忆宫殿 Visible Layout 读写、严格受限 YAML 子集解析器（标量/数组/2 层嵌套 Map/多行块，零三方依赖，H6-A）、人类零摩擦 Auto-Hydration、`palace.yaml` + `.pcos/local.yaml` Multi-Mount 注册表（含 Ring 2 `ro`/`gated-rw`）、Read-Time Schema Adapter（兼容 `legacy-kb` 存量库）、Windows 安全原子写（含 `expected_sha256` 乐观锁）、多后端 `AssetProvider` URI（`local://${ASSETS_ROOT}`/`feishu://`/个人 `gdrive://`，吸收 `kb_asset_locate`，H3-A / H8-A）与 `.pcos/trash/` 30 天软删回收站。
- **EvoKernel 处置**: 推倒重写，彻底替代 `src/core/storage.ts`（2,651L）的 `.evo/` 硬编码与 1:1 `sharedEvoDir` 限制。
