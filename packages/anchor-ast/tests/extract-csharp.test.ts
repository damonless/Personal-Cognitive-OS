import assert from 'node:assert/strict';
import test from 'node:test';
import {
  defaultExtractorRegistry,
  extractSymbolFromSource,
  maskSourceLexical,
  parseSymbolTarget,
  stripCStyleComments,
  stripLeadingCSharpAttributes,
} from '@pcos/anchor-ast';

test('C# lexical masking and comment stripping handle verbatim, interpolated, raw strings, and @identifiers', () => {
  const src = [
    'var a = @"line1 ""q"" \\ // not comment\nclass FakeA {}";',
    'var b = $@"val={{1}} {x + "y"} // not comment";',
    'var c = @$"val={obj.Prop} // not comment";',
    'var d = """\nraw "quotes" ""two""\nclass FakeRaw {}\n""";',
    'var e = $"""interp {1 + 2} // not comment""";',
    'var empty = "";',
    'var @class = 42; // real comment',
  ].join('\n');

  const masked = maskSourceLexical(src, '.cs');
  for (const hidden of ['FakeA', 'FakeRaw', 'not comment', 'real comment']) assert.equal(masked.includes(hidden), false);
  assert.equal(masked.includes('@class'), true);

  const stripped = stripCStyleComments(src, '.cs');
  assert.equal(stripped.includes('class FakeA {}'), true);
  assert.equal(stripped.includes('class FakeRaw {}'), true);
  assert.equal(stripped.includes('real comment'), false);
  assert.equal(stripLeadingCSharpAttributes('  [HttpGet("v1")][Authorize] public void Run() {}').trim(), 'public void Run() {}');
  assert.equal(defaultExtractorRegistry.supportsExtension('.cs'), true);
});

test('C# extractor handles types, generic constraints, properties, ctors, finalizers, attributes, and #if false', () => {
  const cs = [
    'namespace MyApp.Services;',
    'public enum RunMode { Fast, Safe }',
    'public delegate int CodecHandler(byte[] frame);',
    'public record SensorFrame(int Id, double Temp);',
    'public record struct PacketHeader(ushort Magic);',
    'public interface IWorker { string Name { get; } Task RunAsync(); }',
    'public class OrderProcessor { public void Run() { var x = 1; } }',
    '[ServiceTag("core")]',
    'public partial class WorkerService : IWorker {',
    '    public const int MaxBatch = 16;',
    '    private readonly int[] _ports = { 80, 443 };',
    '    public string Name { get; set; } = "worker";',
    '    public int PortCount => _ports.Length;',
    '    public int Total { get { return _ports.Length; } }',
    '    public WorkerService(int id) { }',
    '    ~WorkerService() { }',
    '    partial void OnInit();',
    '    partial void OnInit() { }',
    '    [Retry(3)]',
    '    public async Task<T> Run<T>(T item)',
    '        where T : struct',
    '    { int MaxBatch = 99; return item; }',
    '    public (bool Ok, int Code) Check(int v) => (v > 0, v);',
    '    void IWorker.RunAsync() { }',
    '#if false',
    '    public void DeadMethod() { }',
    '#elif false',
    '    public void DeadElifMethod() { }',
    '#endif',
    '}',
  ].join('\n');

  assert.equal(extractSymbolFromSource(cs, 'Services', '.cs')?.kind, 'namespace');
  assert.equal(extractSymbolFromSource(cs, 'RunMode', '.cs')?.kind, 'enum');
  assert.equal(extractSymbolFromSource(cs, 'CodecHandler', '.cs')?.kind, 'type');
  assert.equal(extractSymbolFromSource(cs, 'SensorFrame', '.cs')?.kind, 'class');
  assert.equal(extractSymbolFromSource(cs, 'PacketHeader', '.cs')?.kind, 'struct');
  assert.equal(extractSymbolFromSource(cs, 'IWorker', '.cs')?.kind, 'interface');
  assert.equal(extractSymbolFromSource(cs, 'DeadMethod', '.cs'), null);
  assert.equal(extractSymbolFromSource(cs, 'DeadElifMethod', '.cs'), null);
  assert.equal(extractSymbolFromSource(cs, '_ports', '.cs', 'WorkerService')?.kind, 'variable');
  assert.equal(extractSymbolFromSource(cs, 'MaxBatch', '.cs', 'WorkerService')?.start_line, 10);
  assert.equal(extractSymbolFromSource(cs, 'Name', '.cs', 'WorkerService')?.kind, 'property');
  assert.equal(extractSymbolFromSource(cs, 'PortCount', '.cs', 'WorkerService')?.kind, 'property');
  assert.equal(extractSymbolFromSource(cs, 'Total', '.cs', 'WorkerService')?.kind, 'property');
  assert.equal(extractSymbolFromSource(cs, 'WorkerService', '.cs', 'WorkerService')?.start_line, 15);
  assert.equal(extractSymbolFromSource(cs, '~WorkerService', '.cs', 'WorkerService')?.start_line, 16);
  assert.equal(extractSymbolFromSource(cs, 'OnInit', '.cs', 'WorkerService')?.start_line, 18);

  const parsedTarget = parseSymbolTarget('src/WorkerService.cs#MyApp.Services.WorkerService.Run');
  assert.equal(parsedTarget.classHint, 'WorkerService');
  assert.equal(parsedTarget.symbolName, 'Run');
  const runMethod = extractSymbolFromSource(cs, parsedTarget.symbolName, '.cs', parsedTarget.classHint);
  assert.equal(runMethod?.kind, 'method');
  assert.equal(runMethod?.start_line, 19);
  assert.equal(runMethod?.end_line, 22);
  assert.equal(extractSymbolFromSource(cs, 'Check', '.cs', 'WorkerService')?.kind, 'method');
  assert.equal(extractSymbolFromSource(cs, 'RunAsync', '.cs', 'WorkerService')?.kind, 'method');
});
