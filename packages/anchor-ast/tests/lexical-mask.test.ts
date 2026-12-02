import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeAstHash,
  computeStructuralSkeletonHash,
  maskSourceLexical,
  stripCStyleComments,
} from '@pcos/anchor-ast';

test('lexical mask preserves 1:1 length and line count across C/C++, TS/JS, Python, Rust', () => {
  const samples: Array<{ ext: string; code: string }> = [
    { ext: '.c', code: 'int x = 1; // comment\n/* block\nline */\nconst char* s = "hi";\n' },
    { ext: '.ts', code: 'const a = `tpl ${1 + 2}`;\nconst r = /[a/b]+/gi;\n' },
    { ext: '.py', code: '# header\ndef f():\n    """doc"""\n    return \'ok\'\n' },
    { ext: '.rs', code: "/* a /* nested */ b */\nfn f<'a>(s: &'a str) -> char { 'x' }\n" },
  ];
  for (const { ext, code } of samples) {
    const masked = maskSourceLexical(code, ext);
    assert.equal(masked.length, code.length, `length mismatch for ${ext}`);
    assert.equal(masked.split('\n').length, code.split('\n').length, `line count mismatch for ${ext}`);
  }
});

test('C/C++ line comment continuation swallows next line except Windows drive path tails', () => {
  const lfContinued = '// comment \\\nvoid FakeLF(void) {}\nvoid RealLF(void) {}\n';
  const maskedLf = maskSourceLexical(lfContinued, '.c');
  assert.equal(maskedLf.includes('FakeLF'), false);
  assert.equal(maskedLf.includes('RealLF'), true);

  const crlfContinued = '// comment \\\r\nvoid FakeCRLF(void) {}\r\nvoid RealCRLF(void) {}\r\n';
  const maskedCrlf = maskSourceLexical(crlfContinued, '.cpp');
  assert.equal(maskedCrlf.includes('FakeCRLF'), false);
  assert.equal(maskedCrlf.includes('RealCRLF'), true);

  const winPath = '// See /workspace/sample-firmware\\\nvoid RealAfterWinPath(void) {}\n';
  const maskedWin = maskSourceLexical(winPath, '.c');
  assert.equal(maskedWin.includes('RealAfterWinPath'), true);

  const strippedWin = stripCStyleComments(winPath, '.c');
  assert.equal(strippedWin.includes('RealAfterWinPath'), true);
});

test('C++ raw strings and C++14 digit separators are masked accurately', () => {
  const cpp = [
    'const char* a = R"raw(void FakeInRaw() {})raw";',
    'const char* b = u8R"(int FakeU8 = 1;)";',
    "int million = 1'000'000;",
    'void RealCpp(void) {}',
  ].join('\n');
  const masked = maskSourceLexical(cpp, '.cpp');
  assert.equal(masked.includes('FakeInRaw'), false);
  assert.equal(masked.includes('FakeU8'), false);
  assert.equal(masked.includes('RealCpp'), true);
  assert.equal(masked.includes('1 000 000'), true);
});

test('TS/JS nested template literals and regex literals vs division', () => {
  const ts = [
    'const msg = `a ${fn(`b ${c}`)} d void fake() {}`;',
    'const re = /[a/b]+/gi;',
    'const ratio = total / count / 2;',
    'function realFn() { return ratio; }',
  ].join('\n');
  const masked = maskSourceLexical(ts, '.ts');
  assert.equal(masked.includes('fake'), false);
  assert.equal(masked.includes('fn('), true);
  assert.equal(masked.includes('total / count / 2'), true);
  assert.equal(masked.includes('function realFn()'), true);
});

test('Rust lifetimes preserved while char literals, raw strings, multiline strings, and nested comments masked', () => {
  const rs = [
    '/* outer /* inner fn fake1() {} */ still comment fn fake2() {} */',
    'let s = r#"fn fake3() {}"#;',
    'let b = br##"fn fake4() {}"##;',
    'let m = "line1\nfn fake5() {}\nline3";',
    "let c1 = '\\''; let c2 = '\\n'; let c3 = '🦀';",
    "pub fn parse<'a>(input: &'a str) -> &'static str { input }",
  ].join('\n');
  const masked = maskSourceLexical(rs, '.rs');
  for (const fake of ['fake1', 'fake2', 'fake3', 'fake4', 'fake5']) {
    assert.equal(masked.includes(fake), false, `${fake} should be masked`);
  }
  assert.equal(masked.includes("<'a>(input: &'a str) -> &'static str"), true);
});

test('Python # comments and triple-quoted strings with escapes are masked', () => {
  const py = [
    '# def fake_comment(): pass',
    '"""',
    'escaped \\"\\"\\" def fake_doc(): pass',
    '"""',
    "'''single triple def fake_single(): pass'''",
    'def real_py():',
    '    return 1',
  ].join('\n');
  const masked = maskSourceLexical(py, '.py');
  assert.equal(masked.includes('fake_comment'), false);
  assert.equal(masked.includes('fake_doc'), false);
  assert.equal(masked.includes('fake_single'), false);
  assert.equal(masked.includes('def real_py():'), true);
});

test('computeAstHash and computeStructuralSkeletonHash distinguish comment/log/logic edits', () => {
  const base = 'function calc(x: number): number {\n  return x + 1;\n}';
  const withComment = 'function calc(x: number): number {\n  // added comment\n  return x + 1;\n}';
  const withLog = 'function calc(x: number): number {\n  console.log("debug", x);\n  return x + 1;\n}';
  const changedLogic = 'function calc(x: number): number {\n  return x + 2;\n}';

  assert.equal(computeAstHash(base, '.ts'), computeAstHash(withComment, '.ts'));
  assert.equal(computeStructuralSkeletonHash(base, '.ts'), computeStructuralSkeletonHash(withComment, '.ts'));

  assert.notEqual(computeAstHash(base, '.ts'), computeAstHash(withLog, '.ts'));
  assert.equal(computeStructuralSkeletonHash(base, '.ts'), computeStructuralSkeletonHash(withLog, '.ts'));

  assert.notEqual(computeAstHash(base, '.ts'), computeAstHash(changedLogic, '.ts'));
  assert.notEqual(computeStructuralSkeletonHash(base, '.ts'), computeStructuralSkeletonHash(changedLogic, '.ts'));
});
