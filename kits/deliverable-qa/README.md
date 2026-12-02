# Kit: `deliverable-qa`（Ring 1）

- **Canonical Scope**: `kits`
- **定位**: 办公与工程交付件（`.xlsx` / `.xls` / `.docx`、提测报告、修改记录、协议表）自动化校验套件。
- **EvoKernel 剥离说明**: 承接原 `EvoKernel/src/tools/deliverable.ts`（2,096 行）的交付件校验能力，按单一职责拆分后作为可选 Ring 1 套件独立演进，**永久禁止回流污染 OS 微内核**。
