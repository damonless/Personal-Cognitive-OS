# `80-Domains/` — 常青领域知识与 Ring 2 Pack 桥接区

- **定位**：存放跨项目长期复用的个人通用领域知识卡，以及指向外挂 **Ring 2 Domain/Employer Packs**（如 `<EMPLOYER_KB_ROOT>`）的语义桥接 MOC。
- **隔离原则**：雇主专有数据通过 `palace.yaml` 默认只读（`mode: ro`）或显式受控回写（`mode: gated-rw`，禁裸 `rw`）挂载，严禁直接复制到个人主仓，确保换工作一键 `unmount` 零残留。
