# Kit: `embedded-power-firmware`（Ring 1）

- **Canonical Scope**: `kits`
- **定位**: 嵌入式电力电子与固件开发领域套件（STM32 ARM / TI C2000 DSP `CHAR_BIT==16` 等跨架构通用规约，零硬编码特定雇主/机型细节）。
- **迁移与桥接目标**:
  - 对接现网 SSOT `<USER_HOME>\Desktop\Inverter\.shared-agents\plugins\embedded-power-firmware-kit`（v2.0.0），通过 `@pcos/host-sync` 实体镜像至各固件仓 `.agents/plugins/`；
  - 提供面向 `<EMPLOYER_KB_ROOT>`（EmployerKB 267 篇工程库）的声明式 **Read-Time Schema Adapter** 与 `ext.embedded_power` 扩展定义；
  - **Phase 3** 承接原 `employer-kb-example` 客户查询能力 `kb_lookup_customer` 作为受控 `pcos_run` 微工具（H8-A）；
  - 新机型/新代码仓 Bootstrap SOP：自动生成单仓 `.agents/PROFILE.md` 实例配置与宫殿 `70-Projects/<slug>/` 索引指针，确保多机型零串扰。
