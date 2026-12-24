import fs from 'node:fs';
import path from 'node:path';

export const RECALL_CORPUS_VERSION = 'ext-003-v1';

const RING0_ZONES = [
  '00-Index',
  '05-Inbox',
  '10-Self',
  '30-Product',
  '40-Architecture',
  '50-Research',
  '60-Learning',
  '70-Projects',
  '70-Projects/demo-beta',
  '80-Domains',
  '90-Capabilities',
  '99-Archive',
];

export const IN_LEXICON_QUERIES = [
  { id: 'inlex-01', query: '过流保护', relevance: { 'ring2-domain:ocp-trip-curve': 2, 'ring2-domain:ocp-shunt-secondary': 1 } },
  { id: 'inlex-02', query: 'overvoltage', relevance: { 'ring2-domain:ovp-clamp-note': 2 } },
  { id: 'inlex-03', query: '锁相环', relevance: { 'ring2-domain:pll-drift-study': 2 } },
  { id: 'inlex-04', query: 'watchdog', relevance: { 'ring2-domain:wdt-reset-seq': 2 } },
  { id: 'inlex-05', query: '死区', relevance: { 'ring2-domain:pwm-deadtime-calc': 2 } },
  { id: 'inlex-06', query: 'inverter', relevance: { 'ring2-domain:inv-bridge-guide': 2 } },
  { id: 'inlex-07', query: '双语 排版', relevance: { 'ring0:bilingual-layout-spec': 2 } },
  { id: 'inlex-08', query: '周报 精简', relevance: { 'ring0:weekly-concise-sop': 2 } },
  { id: 'inlex-09', query: '过温 采样', relevance: { 'ring2-domain:otp-adc-calibration': 2 } },
  {
    id: 'inlex-10',
    query: '表格 审查',
    budgetPressure: true,
    relevance: { 'ring0:spreadsheet-audit-gold': 2, 'ring0:spreadsheet-audit-fill-01': 1 },
  },
];

export const OOV_HOLDOUT_QUERIES = [
  { id: 'oov-01', kind: 'short_cjk', query: '电芯', relevance: { 'ring0:cell-float-curve': 2 } },
  { id: 'oov-02', kind: 'short_cjk', query: '风扇', relevance: { 'ring0:fan-curve-tune': 2 } },
  { id: 'oov-03', kind: 'cjk_phrase', query: '辅源激活', relevance: { 'ring2-domain:aux-supply-ramp': 2 } },
  { id: 'oov-04', kind: 'cjk_phrase', query: '母线电容', relevance: { 'ring2-domain:bus-cap-ripple': 2 } },
  {
    id: 'oov-05',
    kind: 'cjk_phrase',
    query: '脉冲整流',
    budgetPressure: true,
    relevance: { 'ring2-domain:pulse-rectifier-gold': 2, 'ring2-domain:pulse-rectifier-fill-01': 1 },
  },
  { id: 'oov-06', kind: 'camelcase', query: 'pumpValveGuard', relevance: { 'ring2-domain:pump-valve-guard': 2 } },
  { id: 'oov-07', kind: 'snake_case', query: 'coil_bias_offset', relevance: { 'ring2-domain:coil-bias-offset': 2 } },
  { id: 'oov-08', kind: 'error_code', query: 'ERR-409', relevance: { 'ring2-domain:err-409-recovery': 2 } },
  { id: 'oov-09', kind: 'mixed_cjk_code', query: '继电器 ALM-208', relevance: { 'ring2-domain:relay-alm-208': 2 } },
  { id: 'oov-10', kind: 'mixed_cjk_code', query: '冷却 coolingFanLatch', relevance: { 'ring2-domain:cooling-fan-latch': 2 } },
  { id: 'oov-11', kind: 'english_oov', query: 'kalman hysteresis', relevance: { 'ring2-domain:kalman-hysteresis-filter': 2 } },
  { id: 'oov-12', kind: 'english_oov', query: 'snubber ringing', relevance: { 'ring2-domain:snubber-ringing-damping': 2 } },
];

export const UNANSWERABLE_QUERIES = [
  { id: 'unans-01', kind: 'absent_en', query: 'quantum entanglement resonator' },
  { id: 'unans-02', kind: 'absent_cjk', query: '深海声呐阵列' },
  { id: 'unans-03', kind: 'absent_code', query: 'FLT-9876' },
  { id: 'unans-04', kind: 'absent_ident', query: 'hyperionWarpGimbal' },
  { id: 'unans-05', kind: 'partial_noise_en', query: 'capacitor cryogenic nebula basalt' },
  { id: 'unans-06', kind: 'partial_noise_cjk', query: '风扇 航天陀螺仪 磁悬浮轨道' },
  { id: 'unans-07', kind: 'partial_noise_code', query: 'ERR-409 glacier obsidian' },
  { id: 'unans-08', kind: 'partial_noise_en', query: 'kalman vineyard soprano tundra' },
];

export const DUAL_PATH_SCENARIOS = [
  { id: 'dp-01', query: '谐振腔调参', v1: 'ring2-domain:cavity-tuning-v1', v2: 'ring2-domain:cavity-tuning-v2' },
  { id: 'dp-02', query: 'gyroDriftComp', v1: 'ring2-domain:gyro-drift-v1', v2: 'ring2-domain:gyro-drift-v2' },
  { id: 'dp-03', query: 'BLM-512', v1: 'ring0:blm-512-policy-v1', v2: 'ring0:blm-512-policy-v2' },
  {
    id: 'dp-04',
    query: '谐波阻尼抑制',
    v1: 'ring2-domain:harmonic-damping-v1',
    v2: 'ring2-domain:harmonic-damping-v2',
    foldedCaseKey: 'ring2-domain:case-harmonic-bench',
  },
  {
    id: 'dp-05',
    query: '电抗器饱和防护',
    v1: 'ring2-domain:reactor-sat-v1',
    v2: 'ring2-domain:reactor-sat-v2',
    foldedCaseKey: 'ring0:case-reactor-field',
  },
];

function buildPalaceYaml() {
  return [
    'schema_version: 1',
    'palace_id: pcos-recall-accuracy',
    'owner_ring: ring-0',
    'asset_policy:',
    '  employer_allowed_schemes: [local, feishu]',
    '  personal_allowed_schemes: [local, feishu, gdrive]',
    '  public_allowed_schemes: [local, feishu, gdrive]',
    '  max_git_file_bytes: 2097152',
    '  federated_search_backends: []',
    'mounts:',
    '  - id: ring2-domain',
    '    ring: ring-2',
    '    mode: ro',
    '    enabled: true',
    '    local_binding_key: ring2_domain_path',
    '    visibility: personal',
    '  - id: ring2-ops',
    '    ring: ring-2',
    '    mode: ro',
    '    enabled: true',
    '    local_binding_key: ring2_ops_path',
    '    visibility: employer',
    'indexing:',
    '  auto_hydrate_human_notes: true',
    '  strict_validate_agent_writes: true',
    '  trash_retention_days: 30',
    '  decay_audit_days: 180',
    '  lazy_sync_budget_ms: 5',
    '',
  ].join('\n');
}

function buildLocalYaml(domainDir, opsDir) {
  const esc = (p) => p.replace(/\\/g, '\\\\');
  return [
    'schema_version: 1',
    'machine_id: bench-recall',
    'bindings:',
    `  ring2_domain_path: "${esc(domainDir)}"`,
    `  ring2_ops_path: "${esc(opsDir)}"`,
    '',
  ].join('\n');
}

function writeCard(filePath, doc) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const lines = [
    '---',
    `id: ${doc.id}`,
    `type: ${doc.type ?? 'domain'}`,
    `title: "${doc.title}"`,
    `status: ${doc.status ?? 'active'}`,
    `visibility: ${doc.visibility ?? 'personal'}`,
    `editable: ${doc.editable ?? 'human-owned'}`,
    `updated: ${doc.updated ?? '2026-12-20'}`,
    `summary: "${doc.summary}"`,
    ...(doc.tags ? [`tags: [${doc.tags.join(', ')}]`] : []),
    ...(doc.links ? [`links: [${doc.links.join(', ')}]`] : []),
    ...(doc.caused_by ? [`caused_by: [${doc.caused_by.join(', ')}]`] : []),
    ...(doc.supersedes ? [`supersedes: [${doc.supersedes.join(', ')}]`] : []),
    '---',
    `# ${doc.title}`,
    '',
    doc.body,
    '',
  ];
  fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
}

function buildInLexiconCards() {
  return [
    { rel: 'd:domains/ocp-trip-curve.md', id: 'ocp-trip-curve', title: 'OCP Overcurrent Trip Curve', summary: 'Primary overcurrent protection trip threshold and blanking window.', tags: ['ocp', 'overcurrent', 'protection', 'trip'], body: 'Calibrate OCP overcurrent trip delay for inductive transient pulses.' },
    { rel: 'd:domains/ocp-shunt-secondary.md', id: 'ocp-shunt-secondary', title: 'Shunt Resistor Overcurrent Notes', summary: 'Secondary shunt scaling and overcurrent noise filtering notes.', tags: ['shunt', 'overcurrent'], body: 'Reduce sense trace loop inductance to lower overcurrent false trips.' },
    { rel: 'd:domains/ovp-clamp-note.md', id: 'ovp-clamp-note', title: '直流过压保护钳位说明', summary: '过压保护阈值标定与瞬态吸收钳位设计记录。', tags: ['过压保护', '钳位'], body: '发生过压保护事件时记录关断脉冲并检查吸收网络温升。' },
    { rel: 'd:domains/pll-drift-study.md', id: 'pll-drift-study', title: 'PLL Phase Lock Drift Recovery', summary: 'Phase lock loop stability under frequency step disturbances.', tags: ['pll', 'phase', 'lock'], body: 'Tune proportional integral gains to eliminate PLL phase lock drift.' },
    { rel: 'd:domains/wdt-reset-seq.md', id: 'wdt-reset-seq', title: '看门狗复位时序核查', summary: '看门狗喂狗窗口与异常复位原因寄存器快照。', tags: ['看门狗', '复位'], body: '确认看门狗超时前完成关键状态落盘，防止误触发冷启动。' },
    { rel: 'd:domains/pwm-deadtime-calc.md', id: 'pwm-deadtime-calc', title: 'PWM Deadtime Compensation Math', summary: 'Calculate minimum PWM deadtime to avoid bridge shoot-through.', tags: ['deadtime', 'pwm'], body: 'Measure driver skew before shrinking deadtime below 300ns.' },
    { rel: 'd:domains/inv-bridge-guide.md', id: 'inv-bridge-guide', title: '逆变桥臂损耗排查手册', summary: '全桥逆变开关损耗分布与波形振荡分析。', tags: ['逆变', '桥臂'], body: '逆变输出重载时记录导通损耗与结温上升趋势。' },
    { rel: '0:80-Domains/bilingual-layout-spec.md', id: 'bilingual-layout-spec', title: 'Bilingual Formatting Layout Guide', summary: 'Typography, spacing, and layout rules for bilingual technical specs.', tags: ['bilingual', 'formatting', 'layout'], body: 'Keep bilingual section layout consistent with concise prose tables.' },
    { rel: '0:80-Domains/weekly-concise-sop.md', id: 'weekly-concise-sop', title: 'Weekly Report Concise Standard', summary: 'Produce concise weekly status report summaries with action bullets.', tags: ['weekly', 'report', 'concise'], body: 'Trim redundant narrative so each weekly report fits one terse page.' },
    { rel: 'd:domains/otp-adc-calibration.md', id: 'otp-adc-calibration', title: 'OTP ADC Sampling Calibration', summary: 'Overtemperature ADC sampling curve and thermistor offset table.', tags: ['otp', 'overtemperature', 'adc', 'sampling'], body: 'Verify overtemperature ADC sampling linearity across full thermal sweep.' },
    { rel: '0:80-Domains/spreadsheet-audit-gold.md', id: 'spreadsheet-audit-gold', title: 'Spreadsheet Review Audit Primary Checklist', summary: 'Primary spreadsheet review audit rules for xlsx formula integrity, bounds, and reconciliation.', tags: ['spreadsheet', 'xlsx', 'review', 'audit', 'primary'], body: 'Execute spreadsheet review audit checks across every xlsx worksheet before sign-off. Verify formula totals, cell ranges, empty rows, and cross-sheet audit references for deterministic spreadsheet review reproducibility.' },
  ];
}

function buildOovCards() {
  return [
    { rel: '0:80-Domains/cell-float-curve.md', id: 'cell-float-curve', title: '电芯浮充曲线笔记', summary: '电芯浮充参数与常温补偿斜率实测数据。', tags: ['电芯', '浮充'], body: '电芯串并联压差随充放电循环增加时的均衡策略记录。' },
    { rel: '0:80-Domains/fan-curve-tune.md', id: 'fan-curve-tune', title: '风扇调速曲线校验', summary: '风扇转速占空比与机箱风道温升闭环记录。', tags: ['风扇', '风道'], body: '风扇低载区间启用迟滞切换，减少频繁启停噪声。' },
    { rel: 'd:domains/aux-supply-ramp.md', id: 'aux-supply-ramp', title: '辅源激活时序分析', summary: '辅源激活瞬间浪涌电流与欠压锁定排查。', tags: ['辅源激活', '浪涌'], body: '辅源激活阶段测量供电建立斜率与波形过冲幅度。' },
    { rel: 'd:domains/bus-cap-ripple.md', id: 'bus-cap-ripple', title: '母线电容寿命评估', summary: '母线电容纹波电流与等效串联电阻加速模型。', tags: ['母线电容', '纹波'], body: '母线电容并联均流与温升裕度校验报告。' },
    { rel: 'd:domains/pulse-rectifier-gold.md', id: 'pulse-rectifier-gold', title: '脉冲整流核心设计准则', summary: '脉冲整流移相拓扑核心准则、纹波抑制目标与电流均衡评估。', tags: ['脉冲整流', '核心', '移相', '纹波', '均流'], body: '脉冲整流系统在满载跃变下必须满足母线纹波抑制边界。脉冲整流控制回路采用逐周期电流均衡与谐振尖峰衰减方案，避免桥臂应力超标并保持长期运行稳定。' },
    { rel: 'd:domains/pump-valve-guard.md', id: 'pump-valve-guard', title: 'pumpValveGuard Limiter Spec', summary: 'Deterministic bounds for pumpValveGuard transition guard.', tags: ['pumpValveGuard', 'valve'], body: 'Keep pumpValveGuard active until differential pressure settles.' },
    { rel: 'd:domains/coil-bias-offset.md', id: 'coil-bias-offset', title: 'coil_bias_offset Trimming Guide', summary: 'Measure and clear coil_bias_offset drift during startup.', tags: ['coil_bias_offset', 'coil'], body: 'Store trimmed coil_bias_offset baseline in non-volatile slots.' },
    { rel: 'd:domains/err-409-recovery.md', id: 'err-409-recovery', title: 'ERR-409 Recovery Procedure', summary: 'Isolate ERR-409 conflict latch during dual-bank rollover.', tags: ['ERR-409', 'rollover'], body: 'Verify bank checksum before clearing ERR-409 latched flag.' },
    { rel: 'd:domains/relay-alm-208.md', id: 'relay-alm-208', title: '继电器 ALM-208 处置说明', summary: '继电器粘连触发 ALM-208 时的分断与复核流程。', tags: ['继电器', 'ALM-208'], body: '排查继电器驱动线圈电流并复位 ALM-208 告警位。' },
    { rel: 'd:domains/cooling-fan-latch.md', id: 'cooling-fan-latch', title: '冷却 coolingFanLatch 分析', summary: '冷却系统 coolingFanLatch 锁定条件与解除阈值。', tags: ['冷却', 'coolingFanLatch'], body: '确认冷却传感器正常后清除 coolingFanLatch 保持状态。' },
    { rel: 'd:domains/kalman-hysteresis-filter.md', id: 'kalman-hysteresis-filter', title: 'Kalman Hysteresis Filter Design', summary: 'Apply kalman hysteresis smoothing to noisy shaft estimators.', tags: ['kalman', 'hysteresis'], body: 'A dual-band kalman hysteresis loop cuts false zero-crossings.' },
    { rel: 'd:domains/snubber-ringing-damping.md', id: 'snubber-ringing-damping', title: 'Snubber Ringing Damping Notes', summary: 'Size RC snubber ringing suppression branch for high dv/dt.', tags: ['snubber', 'ringing'], body: 'Benchmark snubber ringing decay rate against diode recovery.' },
  ];
}

function buildDualPathAndCaseCards() {
  return [
    { rel: 'd:domains/cavity-tuning-v1.md', id: 'cavity-tuning-v1', status: 'superseded', title: '谐振腔调参方案 v1', summary: '早期谐振腔调参经验值，已被新版参数替代。', tags: ['谐振腔调参'], body: '旧版谐振腔调参流程在低温工况下存在频偏。' },
    { rel: 'd:domains/cavity-tuning-v2.md', id: 'cavity-tuning-v2', status: 'active', supersedes: ['ring2-domain:cavity-tuning-v1'], title: '谐振腔调参方案 v2', summary: '新版谐振腔调参补偿曲线，覆盖全温区收敛。', tags: ['谐振腔调参'], body: '谐振腔调参 v2 增加分段温漂补偿并消除低温频偏。' },
    { rel: 'd:domains/gyro-drift-v1.md', id: 'gyro-drift-v1', status: 'superseded', title: 'gyroDriftComp Baseline v1', summary: 'Deprecated gyroDriftComp calibration routine.', tags: ['gyroDriftComp'], body: 'Legacy gyroDriftComp routine lacked thermal slope scaling.' },
    { rel: 'd:domains/gyro-drift-v2.md', id: 'gyro-drift-v2', status: 'active', supersedes: ['ring2-domain:gyro-drift-v1'], title: 'gyroDriftComp Baseline v2', summary: 'Current gyroDriftComp routine with quadratic compensation.', tags: ['gyroDriftComp'], body: 'Use gyroDriftComp v2 for multi-axis bias stabilization.' },
    { rel: '0:80-Domains/blm-512-policy-v1.md', id: 'blm-512-policy-v1', status: 'superseded', title: 'BLM-512 Threshold Policy v1', summary: 'Superseded BLM-512 trip threshold table.', tags: ['BLM-512'], body: 'Former BLM-512 delay window triggered on cold inrush.' },
    { rel: '0:80-Domains/blm-512-policy-v2.md', id: 'blm-512-policy-v2', status: 'active', supersedes: ['ring0:blm-512-policy-v1'], title: 'BLM-512 Threshold Policy v2', summary: 'Active BLM-512 trip threshold and blanking policy.', tags: ['BLM-512'], body: 'BLM-512 v2 widens blanking window to tolerate cold inrush.' },
    { rel: 'd:domains/harmonic-damping-v1.md', id: 'harmonic-damping-v1', type: 'principle', status: 'superseded', title: '谐波阻尼抑制原则 v1', summary: '旧版谐波阻尼抑制参数设计。', tags: ['谐波阻尼抑制'], body: '旧版谐波阻尼抑制在轻载时存在增益裕度不足。' },
    { rel: 'd:domains/harmonic-damping-v2.md', id: 'harmonic-damping-v2', type: 'principle', status: 'active', supersedes: ['ring2-domain:harmonic-damping-v1'], title: '谐波阻尼抑制原则 v2', summary: '新版谐波阻尼抑制准则，兼容轻载与重载工况。', tags: ['谐波阻尼抑制'], body: '谐波阻尼抑制 v2 采用有源虚拟阻抗实现全负载稳定。' },
    { rel: 'd:projects/demo-alpha/case-harmonic-bench.md', id: 'case-harmonic-bench', type: 'memory', status: 'active', links: ['ring2-domain:harmonic-damping-v2'], title: '台架谐波阻尼抑制验证案例', summary: '台架实测谐波阻尼抑制收敛曲线与相位裕度记录。', tags: ['谐波阻尼抑制', '台架'], body: '验证谐波阻尼抑制 v2 在突变负载下无振荡衰减。' },
    { rel: 'd:domains/reactor-sat-v1.md', id: 'reactor-sat-v1', type: 'principle', status: 'superseded', title: '电抗器饱和防护原则 v1', summary: '旧版电抗器饱和防护限流思路。', tags: ['电抗器饱和防护'], body: '旧版电抗器饱和防护对瞬态直流偏磁响应偏慢。' },
    { rel: 'd:domains/reactor-sat-v2.md', id: 'reactor-sat-v2', type: 'principle', status: 'active', supersedes: ['ring2-domain:reactor-sat-v1'], title: '电抗器饱和防护原则 v2', summary: '新版电抗器饱和防护准则，含快速磁通观测。', tags: ['电抗器饱和防护'], body: '电抗器饱和防护 v2 结合磁通估计提前限幅电流峰值。' },
    { rel: '0:70-Projects/demo-beta/case-reactor-field.md', id: 'case-reactor-field', type: 'memory', status: 'active', caused_by: ['ring2-domain:reactor-sat-v2'], title: '项目电抗器饱和防护复盘', summary: '现场电抗器饱和防护触发波形与偏磁消除复盘。', tags: ['电抗器饱和防护', '复盘'], body: '复盘电抗器饱和防护动作时间并固化观测滤波系数。' },
  ];
}

function buildHardNegatives() {
  return [
    { rel: 'd:domains/hn-protection-only.md', id: 'hn-protection-only', title: 'Mechanical Enclosure Protection', summary: 'IP54 gasket protection ratings for outdoor housings.', tags: ['protection'], body: 'Seal cable glands to sustain moisture protection over ten years.' },
    { rel: 'd:domains/hn-err-4090-noise.md', id: 'hn-err-4090-noise', title: 'ERR-4090 Telemetry Overflow', summary: 'Clear ERR-4090 ring buffer saturation counter.', tags: ['ERR-4090'], body: 'Throttle burst emitters when ERR-4090 increments past threshold.' },
    { rel: 'd:domains/hn-capacitor-generic.md', id: 'hn-capacitor-generic', title: 'Decoupling Capacitor Footprint', summary: 'PCB land pattern dimensions for ceramic capacitor packages.', tags: ['capacitor'], body: 'Standardize SMD capacitor courtyard spacing during layout.' },
    { rel: 'd:domains/hn-fan-partial.md', id: 'hn-fan-partial', title: 'Acoustic Baffle Placement', summary: 'Position intake foam away from 风扇 blades to cut hum.', tags: ['acoustic'], body: 'Check clearance around 风扇 hub during enclosure assembly.' },
    { rel: 'd:domains/hn-phase-only.md', id: 'hn-phase-only', title: 'Three-Phase Wiring Labels', summary: 'Color conventions for field phase cable harnesses.', tags: ['phase'], body: 'Inspect terminal phase markers before commissioning.' },
    { rel: 'd:domains/hn-adc-only.md', id: 'hn-adc-only', title: 'Auxiliary Reference Bias', summary: 'General adc reference decoupling note for control boards.', tags: ['adc'], body: 'Route analog adc grounds toward a single star node.' },
    { rel: 'd:domains/hn-kalman-intro.md', id: 'hn-kalman-intro', title: 'Intro Matrix Notation', summary: 'Brief note mentioning kalman covariance matrix shapes.', tags: ['matrix'], body: 'Keep kalman state vector dimensions compact on fixed-point cores.' },
    { rel: 'd:domains/hn-aux-only.md', id: 'hn-aux-only', title: '辅源散热片固定螺丝', summary: '辅源安装孔距与绝缘垫片选型说明。', tags: ['辅源'], body: '锁紧辅源散热组件时控制力矩避免压裂陶瓷片。' },
    { rel: 'd:domains/hn-bus-only.md', id: 'hn-bus-only', title: '母线铜排折弯半径', summary: '母线铜排镀锡厚度与折弯工艺公差。', tags: ['母线'], body: '校核母线连接点温升与紧固垫圈弹力。' },
    { rel: 'd:domains/hn-valve-only.md', id: 'hn-valve-only', title: 'Check Valve Maintenance', summary: 'Routine brass valve spring inspection schedule.', tags: ['valve'], body: 'Replace worn valve seals during annual outage.' },
  ];
}

function buildBudgetFillers() {
  const cards = [];
  for (let i = 1; i <= 14; i += 1) {
    const idx = String(i).padStart(2, '0');
    cards.push({
      rel: `0:60-Learning/spreadsheet-audit-fill-${idx}.md`,
      id: `spreadsheet-audit-fill-${idx}`,
      title: `Worksheet Notes Archive ${idx}`,
      summary: `Archived xlsx workbook note ${idx} touching spreadsheet reconciliation details and routine review log ${idx}.`,
      tags: ['xlsx', 'archive', `batch-${idx}`, 'worksheet', 'review'],
      body: `Routine workbook entry ${idx} documents cell verification steps, formula snapshots, and reconciliation notes for spreadsheet review batch ${idx}. Extended commentary verifies that budget trimming drops tail spreadsheet fillers while keeping primary audit entries inside the L1 cap.`,
    });
    cards.push({
      rel: `d:domains/pulse-rectifier-fill-${idx}.md`,
      id: `pulse-rectifier-fill-${idx}`,
      title: `脉冲整流历史记录 ${idx}`,
      summary: `历史批次 ${idx} 的脉冲整流常规波形抽检、温升记录与负载工况说明文档。`,
      tags: ['脉冲整流', `批次-${idx}`, '历史', '抽检', '常规'],
      body: `历史批次 ${idx} 记录了常规工况下的脉冲整流输出电压平均值、输入电流波形畸变率及散热器表面温度读数。该条目用于模拟检索预算压力场景，确保低相关度填充卡片在超出二千词元预算时被确定性截断，同时保证高权重核心准则保留在最终召回列表前列。`,
    });
  }
  return cards;
}

function buildBackgroundCards() {
  const cards = [];
  for (let i = 1; i <= 24; i += 1) {
    const idx = String(i).padStart(2, '0');
    if (i <= 8) {
      cards.push({
        rel: `0:50-Research/bg-note-${idx}.md`,
        id: `bg-note-${idx}`,
        title: `Background Research Memo ${idx}`,
        summary: `Generic background research memo ${idx} covering archival indexing checks.`,
        tags: ['background', `res-${idx}`],
        body: `Unrelated synthetic archival memo ${idx} used to stabilize BM25 document frequency statistics.`,
      });
    } else if (i <= 16) {
      cards.push({
        rel: `d:domains/bg-domain-${idx}.md`,
        id: `bg-domain-${idx}`,
        title: `通用工艺档案 ${idx}`,
        summary: `无关背景工艺记录 ${idx}，涵盖装配检验与包装规范。`,
        tags: ['背景', `craft-${idx}`],
        body: `此条目为背景噪声文档 ${idx}，用于稀释词频并检验多环检索排序稳定性。`,
      });
    } else {
      cards.push({
        rel: `o:domains/ops-card-${idx}.md`,
        id: `ops-card-${idx}`,
        visibility: 'employer',
        title: `Operations Procedure ${idx}`,
        summary: `Internal operations checklist ${idx} for staging hardware burn-in.`,
        tags: ['ops', `burnin-${idx}`],
        body: `Verify rack airflow markers and fixture labeling for burn-in lot ${idx}.`,
      });
    }
  }
  return cards;
}

function resolveCardPath(rel, roots) {
  const prefix = rel.slice(0, 2);
  const sub = rel.slice(2);
  if (prefix === '0:') return path.join(roots.palaceRoot, sub);
  if (prefix === 'd:') return path.join(roots.domainDir, sub);
  if (prefix === 'o:') return path.join(roots.opsDir, sub);
  throw new Error(`Unknown card root prefix: ${rel}`);
}

export function generateRecallAccuracyPalace(baseDir) {
  const palaceRoot = path.join(baseDir, 'recall-palace');
  const domainDir = path.join(baseDir, 'ring2-domain');
  const opsDir = path.join(baseDir, 'ring2-ops');
  for (const zone of RING0_ZONES) fs.mkdirSync(path.join(palaceRoot, zone), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(domainDir, 'domains'), { recursive: true });
  fs.mkdirSync(path.join(domainDir, 'projects', 'demo-alpha'), { recursive: true });
  fs.mkdirSync(path.join(opsDir, 'domains'), { recursive: true });

  fs.writeFileSync(path.join(palaceRoot, 'palace.yaml'), buildPalaceYaml(), 'utf8');
  fs.writeFileSync(path.join(palaceRoot, '.pcos', 'local.yaml'), buildLocalYaml(domainDir, opsDir), 'utf8');

  writeCard(path.join(palaceRoot, '00-Index', 'home.md'), {
    id: 'recall-home-atlas',
    type: 'atlas',
    title: 'Recall Accuracy Palace Atlas',
    summary: 'Root atlas index for the synthetic multi-ring recall accuracy corpus.',
    tags: ['atlas', 'index'],
    body: 'Entry point for multi-ring bilingual recall accuracy regression checks.',
  });
  writeCard(path.join(palaceRoot, '10-Self', 'pref-concise-recall.md'), {
    id: 'pref-concise-recall',
    type: 'preference',
    title: 'Concise Benchmark Preference',
    summary: 'Keep benchmark assertions deterministic and zero-LLM.',
    tags: ['preference'],
    body: 'Measure deterministic retrieval quality without LLM judges.',
  });

  const roots = { palaceRoot, domainDir, opsDir };
  const allCards = [
    ...buildInLexiconCards(),
    ...buildOovCards(),
    ...buildDualPathAndCaseCards(),
    ...buildHardNegatives(),
    ...buildBudgetFillers(),
    ...buildBackgroundCards(),
  ];
  for (const card of allCards) writeCard(resolveCardPath(card.rel, roots), card);

  return { palaceRoot, domainDir, opsDir, expectedDocs: allCards.length + 2 };
}
