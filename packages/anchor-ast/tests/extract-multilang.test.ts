import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
  buildFingerprintsForTargets,
  extractSymbolFingerprint,
  extractSymbolFingerprintAsync,
  extractSymbolFromSource,
  parseSymbolTarget,
  toCodeAnchor,
} from '@pcos/anchor-ast';

test('TS/JS generics, arrow functions, classHint isolation, interfaces, overloads, and false hits', () => {
  const ts = [
    'const tpl = `function fakeTpl() {}`;',
    'const re = /function fakeRe() {}/;',
    'interface Runner {',
    '  run(id: string): Promise<void>;',
    '}',
    'export function processItem(x: string): string;',
    'export function processItem(x: number): number;',
    'export function processItem(x: string | number): string | number {',
    '  return x;',
    '}',
    'export const buildResult = <T extends { id: string }>(item: T): { ok: boolean } => {',
    '  return { ok: item.id.length > 0 };',
    '};',
    'export const inlineArrow = (n: number): number => n * 2;',
    'class ClassA {',
    '  async run(x: number): Promise<number> {',
    '    return x;',
    '  }',
    '}',
    'class ClassB {',
    '  run(x: number): number {',
    '    return x + 1;',
    '  }',
    '}',
  ].join('\n');

  assert.equal(extractSymbolFromSource(ts, 'fakeTpl', '.ts'), null);
  assert.equal(extractSymbolFromSource(ts, 'fakeRe', '.ts'), null);

  const ifaceRun = extractSymbolFromSource(ts, 'run', '.ts', 'Runner');
  assert.ok(ifaceRun);
  assert.equal(ifaceRun.kind, 'method');
  assert.equal(ifaceRun.start_line, 4);

  const overloaded = extractSymbolFromSource(ts, 'processItem', '.ts');
  assert.ok(overloaded);
  assert.equal(overloaded.start_line, 8);
  assert.equal(overloaded.end_line, 10);

  const arrow = extractSymbolFromSource(ts, 'buildResult', '.ts');
  assert.ok(arrow);
  assert.equal(arrow.start_line, 11);
  assert.equal(arrow.end_line, 13);

  const exprArrow = extractSymbolFromSource(ts, 'inlineArrow', '.ts');
  assert.ok(exprArrow);
  assert.equal(exprArrow.start_line, 14);
  assert.equal(exprArrow.end_line, 14);

  const runB = extractSymbolFromSource(ts, 'run', '.ts', 'ClassB');
  assert.ok(runB);
  assert.equal(runB.start_line, 21);
  assert.equal(runB.end_line, 23);
});

test('Python decorators, multiline typed async def, triple quotes, classHint, and constants', () => {
  const py = [
    '# def fake_py(): pass',
    'MAX_RETRIES: int = 3',
    '',
    '@auth_required',
    '@route(',
    '    "/api/v1/items"',
    ')',
    'async def fetch_items(',
    '    limit: int = 10',
    ') -> dict[str, int]:',
    '    """',
    'def fake_inside_doc(): pass',
    '    """',
    '    MAX_RETRIES = 99',
    '    items = [',
    '        1,',
    '        2,',
    '    ]',
    '    return {"count": len(items)}',
    '',
    'class Sensor:',
    '    def calibrate(self) -> int:',
    '        return 1',
    '',
    'class Other:',
    '    def calibrate(self) -> int:',
    '        return 2',
  ].join('\n');

  assert.equal(extractSymbolFromSource(py, 'fake_py', '.py'), null);
  assert.equal(extractSymbolFromSource(py, 'fake_inside_doc', '.py'), null);

  const topConst = extractSymbolFromSource(py, 'MAX_RETRIES', '.py');
  assert.ok(topConst);
  assert.equal(topConst.kind, 'variable');
  assert.equal(topConst.start_line, 2);

  const decorated = extractSymbolFromSource(py, 'fetch_items', '.py');
  assert.ok(decorated);
  assert.equal(decorated.kind, 'function');
  assert.equal(decorated.start_line, 4);
  assert.equal(decorated.end_line, 19);

  const sensorCal = extractSymbolFromSource(py, 'calibrate', '.py', 'Sensor');
  assert.ok(sensorCal);
  assert.equal(sensorCal.kind, 'method');
  assert.equal(sensorCal.start_line, 22);
  assert.equal(sensorCal.end_line, 23);
});

test('Rust lifetimes, where-clause trailing comma, impl Trait for Type, macro_rules!, and masked literals', () => {
  const rs = [
    '/* /* fn fake_nested() {} */ */',
    'const RAW: &str = r#"fn fake_raw() {}"#;',
    'const MULTI: &str = "line1\nfn fake_multi() {}\nline3";',
    'pub struct Parser<\'a, T> {',
    '    buf: &\'a [T],',
    '}',
    'pub trait Decode { fn parse(&self) -> usize; }',
    'impl<\'a, T: Iterator<Item = u8>> Decode for Parser<\'a, T>',
    'where',
    '    T: Clone,',
    '{',
    '    pub fn parse(&self) -> usize {',
    '        self.buf.len()',
    '    }',
    '}',
    'pub enum Mode { Fast, Safe }',
    'pub type ByteSlice<\'a> = &\'a [u8];',
    'pub const MAX_BUF: usize = 1024;',
    'macro_rules! make_id {',
    '    ($x:expr) => { $x };',
    '}',
  ].join('\n');

  assert.equal(extractSymbolFromSource(rs, 'fake_nested', '.rs'), null);
  assert.equal(extractSymbolFromSource(rs, 'fake_raw', '.rs'), null);
  assert.equal(extractSymbolFromSource(rs, 'fake_multi', '.rs'), null);

  const parseFn = extractSymbolFromSource(rs, 'parse', '.rs', 'Parser');
  assert.ok(parseFn);
  assert.equal(parseFn.kind, 'method');
  assert.equal(parseFn.start_line, 14);
  assert.equal(parseFn.end_line, 16);

  assert.equal(extractSymbolFromSource(rs, 'Parser', '.rs')?.kind, 'struct');
  assert.equal(extractSymbolFromSource(rs, 'Decode', '.rs')?.kind, 'interface');
  assert.equal(extractSymbolFromSource(rs, 'Mode', '.rs')?.kind, 'enum');
  assert.equal(extractSymbolFromSource(rs, 'ByteSlice', '.rs')?.kind, 'type');
  assert.equal(extractSymbolFromSource(rs, 'MAX_BUF', '.rs')?.kind, 'variable');
  assert.equal(extractSymbolFromSource(rs, 'make_id', '.rs')?.kind, 'macro');
});

test('parseSymbolTarget, barrel fallback, workspace confinement, and toCodeAnchor', async () => {
  const winSpec = parseSymbolTarget('C:\\repo\\src\\a.ts:runTask');
  assert.equal(winSpec.fileHint, 'C:/repo/src/a.ts');
  assert.equal(winSpec.symbolName, 'runTask');
  assert.equal(winSpec.isWholeFile, false);

  const nsSpec = parseSymbolTarget('pkg/mod.cpp#ns::ClassA::step');
  assert.equal(nsSpec.fileHint, 'pkg/mod.cpp');
  assert.equal(nsSpec.classHint, 'ClassA');
  assert.equal(nsSpec.symbolName, 'step');

  const wholeSpec = parseSymbolTarget('src/core/mod.rs');
  assert.equal(wholeSpec.isWholeFile, true);

  const bareClass = parseSymbolTarget('Parser::parse');
  assert.equal(bareClass.classHint, 'Parser');
  assert.equal(bareClass.symbolName, 'parse');

  const bareSym = parseSymbolTarget('ControlLoop_Step');
  assert.equal(bareSym.symbolName, 'ControlLoop_Step');
  assert.equal(bareSym.isWholeFile, false);

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-ast-test-'));
  try {
    const srcDir = path.join(tmp, 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    fs.writeFileSync(path.join(srcDir, 'index.ts'), "export { greet } from './greet.js';\n", 'utf8');
    fs.writeFileSync(
      path.join(srcDir, 'greet.ts'),
      'export function greet(name: string): string {\n  return `hi ${name}`;\n}\n',
      'utf8'
    );

    const fpSync = extractSymbolFingerprint(tmp, 'src/index.ts#greet');
    assert.ok(fpSync);
    assert.equal(fpSync.file, 'src/greet.ts');
    assert.equal(fpSync.kind, 'function');

    const fpAsync = await extractSymbolFingerprintAsync(tmp, 'src/greet.ts');
    assert.ok(fpAsync);
    assert.equal(fpAsync.kind, 'file');

    const anchor = toCodeAnchor('demo-repo', fpSync);
    assert.equal(anchor.repo_id, 'demo-repo');
    assert.equal(anchor.file, 'src/greet.ts');
    assert.equal(anchor.signature_hash, fpSync.ast_hash);
    assert.equal(anchor.line_start, 1);

    const escapeFp = extractSymbolFingerprint(tmp, '../outside.ts#evil');
    assert.equal(escapeFp, null);

    const batch = buildFingerprintsForTargets(tmp, ['src/index.ts#greet', 'missingSym']);
    assert.deepEqual(batch.resolvedSymbols, ['src/index.ts#greet']);
    assert.deepEqual(batch.missingSymbols, ['missingSym']);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
