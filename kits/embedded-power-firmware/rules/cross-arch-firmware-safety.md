---
id: kit-epf-rule-cross-arch-safety
type: rule
title: Cross-Architecture Firmware Safety
status: active
updated: 2026-12-04
summary: Enforce portable integer widths, ISR/DMA atomicity, and fixed-point saturation across MCU and DSP targets.
tags:
  - embedded-firmware
  - power-electronics
  - portability
visibility: public
editable: human-owned
policy_level: default-preference
---

# Cross-Architecture Firmware Safety

## 1. Word-Width & Integer Portability

- Never assume 8-bit `char` or `sizeof(byte) == 1` across targets; some DSP architectures use 16-bit addressable words.
- Use explicit fixed-width types or target-validated typedefs for protocol frames, bitfields, and EEPROM/flash serialization.
- Express buffer lengths and DMA transfer counts in target-independent element counts rather than raw byte assumptions.

## 2. ISR, DMA & Control-Loop Atomicity

- Keep high-frequency control ISRs deterministic, non-blocking, and free of dynamic allocation.
- Guard multi-word shared state between background tasks and ISRs with atomic snapshots or critical sections.
- Maintain hardware peripheral access behind a thin HAL boundary so control logic stays testable and portable.

## 3. Fixed-Point Arithmetic & Saturation

- Guard against signed/unsigned promotion and intermediate multiplication overflow before right-shifting.
- Clamp integrators, duty cycles, and protection thresholds explicitly with saturating bounds rather than wrap-around.
