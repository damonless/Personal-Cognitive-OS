import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSymbolFromSource } from '@pcos/anchor-ast';

test('STM32 HAL / CMSIS qualifiers, attributes, and typedef struct/enum aliases', () => {
  const stm32 = [
    'typedef struct {',
    '  uint32_t Instance;',
    '  uint32_t State;',
    '} TIM_HandleTypeDef;',
    '',
    'typedef enum _Fault {',
    '  FAULT_NONE = 0,',
    '  FAULT_OVP = 1',
    '} Fault_e;',
    '',
    '__attribute__((section(".ramfunc"), noinline))',
    '__weak void HAL_TIM_PeriodElapsedCallback(TIM_HandleTypeDef *htim) {',
    '  (void)htim;',
    '}',
    '',
    '__STATIC_INLINE uint32_t ReadCounter(const TIM_HandleTypeDef *htim) {',
    '  return htim->Instance;',
    '}',
  ].join('\n');

  const tim = extractSymbolFromSource(stm32, 'TIM_HandleTypeDef', '.h');
  assert.ok(tim);
  assert.equal(tim.kind, 'struct');
  assert.equal(tim.start_line, 1);
  assert.equal(tim.end_line, 4);

  const fault = extractSymbolFromSource(stm32, 'Fault_e', '.h');
  assert.ok(fault);
  assert.equal(fault.kind, 'enum');
  assert.equal(fault.start_line, 6);
  assert.equal(fault.end_line, 9);

  const cb = extractSymbolFromSource(stm32, 'HAL_TIM_PeriodElapsedCallback', '.c');
  assert.ok(cb);
  assert.equal(cb.kind, 'function');
  assert.equal(cb.start_line, 12);
  assert.equal(cb.end_line, 14);

  const inlineFn = extractSymbolFromSource(stm32, 'ReadCounter', '.h');
  assert.ok(inlineFn);
  assert.equal(inlineFn.kind, 'function');
  assert.equal(inlineFn.start_line, 16);
  assert.equal(inlineFn.end_line, 18);
});

test('TI C2000 DSP pragma exclusion, __interrupt ISR, and multiline #define macro', () => {
  const c2000 = [
    '#pragma CODE_SECTION(ControlLoop_Step, ".TI.ramfunc")',
    '',
    'void ControlLoop_Step(void) {',
    '  volatile int duty = 50;',
    '}',
    '',
    '__interrupt void epwm1_isr(void) {',
    '  PieCtrlRegs.PIEACK.all = PIEACK_GROUP3;',
    '}',
    '',
    '#define EPWM_SET_CMPA(base, val) \\',
    '  do { \\',
    '    HWREGH((base) + 0x10U) = (val); \\',
    '  } while (0)',
  ].join('\n');

  const step = extractSymbolFromSource(c2000, 'ControlLoop_Step', '.c');
  assert.ok(step);
  assert.equal(step.kind, 'function');
  assert.equal(step.start_line, 3);
  assert.equal(step.end_line, 5);

  const isr = extractSymbolFromSource(c2000, 'epwm1_isr', '.c');
  assert.ok(isr);
  assert.equal(isr.kind, 'function');
  assert.equal(isr.start_line, 7);
  assert.equal(isr.end_line, 9);

  const macro = extractSymbolFromSource(c2000, 'EPWM_SET_CMPA', '.h');
  assert.ok(macro);
  assert.equal(macro.kind, 'macro');
  assert.equal(macro.start_line, 11);
  assert.equal(macro.end_line, 14);

  const eofBackslash = '#define TRAILING_MACRO(x) \\';
  const trailing = extractSymbolFromSource(eofBackslash, 'TRAILING_MACRO', '.h');
  assert.ok(trailing);
  assert.equal(trailing.end_line, 1);
});

test('C/C++ comment continuations, block comments, #if 0 dead branches, and #ifdef braces', () => {
  const src = [
    '// continued comment \\',
    'void FakeContinued(void) {}',
    '',
    '// /workspace/sample-firmware\\',
    'void RealAfterWinPath(void) {',
    '  return;',
    '}',
    '',
    '/* void FakeInBlock(void) {} */',
    '',
    '#if 0',
    'void DeadFunc(void) {}',
    '#endif',
    '',
    'void BranchyFn(int x) {',
    '#ifdef USE_ALT',
    '  if (x > 0) {',
    '#else',
    '  if (x >= 0) {',
    '#endif',
    '    x++;',
    '  }',
    '}',
  ].join('\n');

  assert.equal(extractSymbolFromSource(src, 'FakeContinued', '.c'), null);
  assert.equal(extractSymbolFromSource(src, 'FakeInBlock', '.c'), null);
  assert.equal(extractSymbolFromSource(src, 'DeadFunc', '.c'), null);

  const real = extractSymbolFromSource(src, 'RealAfterWinPath', '.c');
  assert.ok(real);
  assert.equal(real.start_line, 5);
  assert.equal(real.end_line, 7);

  const branchy = extractSymbolFromSource(src, 'BranchyFn', '.c');
  assert.ok(branchy);
  assert.equal(branchy.start_line, 15);
  assert.equal(branchy.end_line, 23);
});

test('C/C++ forward declarations, header fallback, Class::method, init list, overloads, and scope', () => {
  const headerOnly = 'struct MotorCfg;\nextern int g_ticks;\nvoid InitAdc(int ch);\n';
  const hdrFn = extractSymbolFromSource(headerOnly, 'InitAdc', '.h');
  assert.ok(hdrFn);
  assert.equal(hdrFn.kind, 'function');
  assert.equal(hdrFn.start_line, 3);

  const cpp = [
    'int g_busVoltage = 400;',
    '',
    'void InitAdc(int ch);',
    'void InitAdc(int ch) {',
    '  int g_busVoltage = ch;',
    '  (void)g_busVoltage;',
    '}',
    '',
    'class Controller {',
    'public:',
    '  Controller(int a, int b);',
    '  int step(int x);',
    '  int step(double x);',
    '};',
    '',
    'Controller::Controller(int a, int b) : m_a{a}, m_b{b} {',
    '  m_a += 1;',
    '}',
    '',
    'int Controller::step(int x) {',
    '  return x + 1;',
    '}',
    '',
    'int Controller::step(double x) {',
    '  return (int)x;',
    '}',
  ].join('\n');

  const globalVar = extractSymbolFromSource(cpp, 'g_busVoltage', '.cpp');
  assert.ok(globalVar);
  assert.equal(globalVar.kind, 'variable');
  assert.equal(globalVar.start_line, 1);

  const initDef = extractSymbolFromSource(cpp, 'InitAdc', '.cpp');
  assert.ok(initDef);
  assert.equal(initDef.start_line, 4);
  assert.equal(initDef.end_line, 7);

  const ctor = extractSymbolFromSource(cpp, 'Controller', '.cpp', 'Controller');
  assert.ok(ctor);
  assert.equal(ctor.start_line, 16);
  assert.equal(ctor.end_line, 18);

  const overloaded = extractSymbolFromSource(cpp, 'step', '.cpp', 'Controller');
  assert.ok(overloaded);
  assert.equal(overloaded.start_line, 20);
  assert.equal(overloaded.end_line, 26);
  assert.equal(overloaded.skeleton_hash.includes('|'), true);
});
