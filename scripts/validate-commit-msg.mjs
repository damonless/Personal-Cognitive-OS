import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_TYPES = Object.freeze([
  'feat',
  'refactor',
  'perf',
  'fix',
  'docs',
  'test',
  'chore',
  'build',
  'ci',
  'revert',
]);

export const TIER2_TYPES = Object.freeze(['feat', 'refactor', 'perf']);

export const ALLOWED_SCOPES = Object.freeze([
  'contracts',
  'palace',
  'index',
  'ast',
  'gatekeeper',
  'telemetry',
  'exec',
  'curator',
  'host-sync',
  'mcp',
  'cli',
  'kits',
  'docs',
  'tooling',
  'multi',
]);

export const PROTOCOL_TRAILERS = Object.freeze([
  'Scopes',
  'Decision',
  'Rejected',
  'Invariant',
  'Supersedes',
  'Breaking',
  'Verify',
  'Refs',
]);

export const FORBIDDEN_TRAILERS = Object.freeze([
  'Model',
  'Assisted-by',
  'Co-authored-by',
  'Generated-by',
]);

export const PASSTHROUGH_TRAILERS = Object.freeze([
  'Signed-off-by',
  'Reviewed-by',
  'Acked-by',
  'Cherry-picked-from',
]);

const ALLOWED_TYPE_SET = new Set(ALLOWED_TYPES);
const TIER2_TYPE_SET = new Set(TIER2_TYPES);
const ALLOWED_SCOPE_SET = new Set(ALLOWED_SCOPES);
const KNOWN_TRAILER_SET = new Set([...PROTOCOL_TRAILERS, ...PASSTHROUGH_TRAILERS]);
const FORBIDDEN_TRAILER_SET = new Set(FORBIDDEN_TRAILERS.map((k) => k.toLowerCase()));
const ARCH_TRAILER_SET = new Set(['Decision', 'Rejected', 'Invariant', 'Supersedes']);

const EXEMPT_HEADER_RE = /^(Merge |Revert "|fixup! |squash! |amend! )/;
const SCISSORS_RE = /^# -+ >8 -+$/m;
const TRAILER_LINE_RE = /^([A-Za-z][A-Za-z0-9-]*):\s+(.*)$/;
const HEADER_STRICT_RE = /^([a-z]+)\(([a-z0-9-]+)\)(!)?: (?! )(.+)$/;
const HEADER_LOOSE_RE = /^([A-Za-z0-9_-]+)(?:\(([^)]*)\))?(!)?:\s*(.*)$/;
const ASCII_PRINTABLE_RE = /^[\x20-\x7E]+$/;
const ARCH_VALUE_RE = /^\[([a-z0-9][a-z0-9-]{1,63})\]\s+(\S.*)$/;
const SUPERSEDES_VALUE_RE = /^(?:([0-9a-f]{7,40})\s+)?\[([a-z0-9][a-z0-9-]{1,63})\]\s+(\S.*)$/;
const PLACEHOLDER_SLOP_RE = /^(?:none|todo|tbd|wip|n\/a|na|tba|pending|\.\.\.|[-?]+)\.?$/i;

function addErr(errors, code, message, hint) {
  errors.push({ code, message, hint });
}

function isPlaceholderSlop(value) {
  const trimmed = String(value ?? '').trim();
  return !trimmed || PLACEHOLDER_SLOP_RE.test(trimmed);
}

function isValidVerifyValue(value) {
  const trimmed = String(value ?? '').trim();
  if (isPlaceholderSlop(trimmed)) return false;
  const naMatch = trimmed.match(/^n\/a(?:\s*\((.*)\))?$/i);
  if (naMatch) {
    const reason = (naMatch[1] ?? '').trim();
    if (!reason || isPlaceholderSlop(reason)) return false;
  }
  return true;
}

/**
 * Parse a raw Git commit message into header, body, and native trailers.
 * @param {string} raw
 */
export function parseCommitMessage(raw) {
  let text = String(raw ?? '').replace(/\r\n/g, '\n');
  const scissorsMatch = text.match(SCISSORS_RE);
  if (scissorsMatch && typeof scissorsMatch.index === 'number') {
    text = text.slice(0, scissorsMatch.index);
  }
  const stripped = text
    .split('\n')
    .filter((line) => !line.startsWith('#'))
    .join('\n')
    .replace(/^(?:[ \t]*\n)+/, '')
    .replace(/(?:\n[ \t]*)+$/, '');

  if (!stripped.trim()) return { header: '', body: '', trailers: [] };

  const paragraphs = stripped
    .split(/\n\s*\n/)
    .map((p) => p.replace(/^(?:[ \t]*\n)+/, '').replace(/(?:\n[ \t]*)+$/, ''))
    .filter((p) => p.trim().length > 0);

  if (paragraphs.length === 0) return { header: '', body: '', trailers: [] };

  const header = paragraphs[0];
  let trailers = [];
  let body = '';

  if (paragraphs.length >= 2) {
    const lastParagraph = paragraphs[paragraphs.length - 1];
    const nonEmptyLines = lastParagraph
      .split('\n')
      .map((l) => l.trimEnd())
      .filter((l) => l.trim().length > 0);
    const allTrailerLines =
      nonEmptyLines.length > 0 && nonEmptyLines.every((line) => TRAILER_LINE_RE.test(line));

    if (allTrailerLines) {
      trailers = nonEmptyLines.map((line) => {
        const match = line.match(TRAILER_LINE_RE);
        return { key: match[1], value: match[2].trim(), line };
      });
      body = paragraphs.slice(1, -1).join('\n\n');
    } else {
      body = paragraphs.slice(1).join('\n\n');
    }
  }
  return { header, body, trailers };
}

function validateSubject(subject, errors) {
  if (subject.length < 2) {
    addErr(errors, 'header-subject-short', 'Subject must be at least 2 characters.', 'Provide a concise imperative summary.');
  }
  if (!/^[a-z0-9]/.test(subject)) {
    addErr(errors, 'header-subject-case', 'Subject must start with a lowercase ASCII letter or digit.', 'Use imperative lowercase start, e.g. `add schema validator`.');
  }
  if (subject.endsWith('.')) {
    addErr(errors, 'header-subject-period', 'Subject must not end with a period.', 'Remove the trailing `.` from the header.');
  }
}

function validateHeader(header, errors) {
  if (header.includes('\n')) {
    addErr(errors, 'header-multiline', 'Header paragraph must be a single line separated from body by a blank line.', 'Insert a blank line between header and body.');
    return null;
  }
  if (header.length > 72) {
    addErr(errors, 'header-too-long', `Header is ${header.length} chars (max 72).`, 'Shorten the subject to keep header <= 72 chars.');
  }
  if (!ASCII_PRINTABLE_RE.test(header)) {
    addErr(errors, 'header-non-ascii', 'Header must contain English ASCII characters only.', 'Rewrite the commit header in concise English.');
  }
  const strict = header.match(HEADER_STRICT_RE);
  const loose = strict ? null : header.match(HEADER_LOOSE_RE);
  if (!strict && (!loose || loose[2] === undefined)) {
    addErr(errors, 'header-format', 'Header must match `<type>(<scope>)[!]: <subject>`.', 'Example: `feat(contracts): add layer 0 schema validator`.');
    return null;
  }
  const [, type, scope, bang, rawSubject] = strict ?? loose;
  const subject = rawSubject ?? '';
  const parsed = { type, scope, breaking: Boolean(bang), subject };
  if (!ALLOWED_TYPE_SET.has(type)) {
    addErr(errors, 'header-type-invalid', `Invalid commit type "${type}".`, `Allowed types: ${ALLOWED_TYPES.join(', ')}.`);
  }
  if (!ALLOWED_SCOPE_SET.has(scope)) {
    addErr(errors, 'header-scope-invalid', `Unknown scope "${scope}".`, `Allowed scopes: ${ALLOWED_SCOPES.join(', ')}.`);
  }
  if (!strict && (!subject || !/^[^ ]/.test(subject) || !header.includes(': '))) {
    addErr(errors, 'header-format', 'Header must have a single space after `:`.', 'Example: `fix(tooling): guard empty payload`.');
  } else {
    validateSubject(subject, errors);
  }
  return parsed;
}

function validateTrailers(trailers, parsedHeader, isTier2, errors) {
  for (const t of trailers) {
    if (FORBIDDEN_TRAILER_SET.has(t.key.toLowerCase())) {
      addErr(errors, 'trailer-forbidden', `Forbidden attribution trailer "${t.key}:" is not allowed.`, `Remove ${t.key}: (forbidden: ${FORBIDDEN_TRAILERS.join(', ')}).`);
    } else if (!KNOWN_TRAILER_SET.has(t.key)) {
      addErr(errors, 'trailer-key-unknown', `Unknown trailer key "${t.key}".`, `Allowed trailers: ${[...PROTOCOL_TRAILERS, ...PASSTHROUGH_TRAILERS].join(', ')}.`);
    }
  }

  const verifyList = trailers.filter((t) => t.key === 'Verify');
  if (verifyList.length === 0) {
    addErr(errors, 'trailer-verify-missing', 'Required `Verify:` trailer is missing.', 'Add `Verify: <command + observed result>` or `Verify: n/a (<reason>)`.');
  } else {
    for (const vt of verifyList) {
      if (!isValidVerifyValue(vt.value)) {
        addErr(errors, 'trailer-verify-placeholder', `Invalid Verify trailer value "${vt.value}".`, 'Provide command + observed result or `n/a (<reason>)`.');
      }
    }
  }

  if (parsedHeader?.scope === 'multi') {
    const scopesList = trailers.filter((t) => t.key === 'Scopes');
    if (scopesList.length === 0) {
      addErr(errors, 'trailer-scopes-missing', 'Commits with scope `multi` require a `Scopes:` trailer.', 'Add `Scopes: <scope-a>, <scope-b>` (>= 2 canonical scopes, excluding `multi`).');
    } else {
      for (const st of scopesList) {
        const parts = st.value.split(',').map((s) => s.trim()).filter(Boolean);
        const invalid = parts.filter((s) => s === 'multi' || !ALLOWED_SCOPE_SET.has(s));
        const unique = new Set(parts.filter((s) => s !== 'multi' && ALLOWED_SCOPE_SET.has(s)));
        if (invalid.length > 0 || unique.size < 2) {
          addErr(errors, 'trailer-scopes-invalid', `Invalid \`Scopes:\` trailer "${st.value}".`, 'Provide >= 2 unique canonical scopes separated by commas, excluding `multi`.');
        }
      }
    }
  }

  if (parsedHeader?.breaking) {
    const breakingList = trailers.filter((t) => t.key === 'Breaking');
    if (breakingList.length === 0) {
      addErr(errors, 'trailer-breaking-missing', 'Breaking commits (`!`) require a `Breaking:` trailer.', 'Add `Breaking: <migration or contract impact>`.');
    } else if (breakingList.some((bt) => isPlaceholderSlop(bt.value))) {
      addErr(errors, 'trailer-breaking-placeholder', 'Breaking trailer cannot be a placeholder.', 'Describe the actual breaking change.');
    }
  }

  const archList = trailers.filter((t) => ARCH_TRAILER_SET.has(t.key));
  if (isTier2 && archList.length === 0) {
    addErr(errors, 'tier2-trailer-missing', 'Tier 2 commit requires at least one of Decision/Rejected/Invariant/Supersedes.', 'Add `Decision: [<kebab-key>] <rationale>`.');
  }
  for (const at of archList) {
    const re = at.key === 'Supersedes' ? SUPERSEDES_VALUE_RE : ARCH_VALUE_RE;
    const m = at.value.match(re);
    const statement = at.key === 'Supersedes' ? m?.[3] : m?.[2];
    if (!m) {
      addErr(errors, at.key === 'Supersedes' ? 'trailer-supersedes-format' : 'trailer-arch-format', `Invalid ${at.key} trailer "${at.value}".`, `Expected \`${at.key}: [<kebab-key>] <statement>\` (2-64 char kebab-key).`);
    } else if (isPlaceholderSlop(statement)) {
      addErr(errors, 'trailer-arch-placeholder', `Placeholder text in ${at.key} trailer "${at.value}".`, 'Provide a concrete statement after `[<kebab-key>]`.');
    }
  }
}

/**
 * Validate a commit message against PCOS Agent-Native Commit policy.
 * @param {string} raw
 */
export function validateCommitMessage(raw) {
  const { header, body, trailers } = parseCommitMessage(raw);
  const errors = [];
  if (!header) {
    errors.push({
      code: 'header-missing',
      message: 'Commit header is missing.',
      hint: 'Start with `<type>(<scope>)[!]: <subject>` (<= 72 chars).',
    });
    return { valid: false, exempted: false, tier: 1, header, parsedHeader: null, body, trailers, errors };
  }
  if (!header.includes('\n') && EXEMPT_HEADER_RE.test(header)) {
    return { valid: true, exempted: true, tier: 0, header, parsedHeader: null, body, trailers, errors: [] };
  }
  const parsedHeader = validateHeader(header, errors);
  const isTier2 = Boolean(
    parsedHeader &&
      (TIER2_TYPE_SET.has(parsedHeader.type) || parsedHeader.scope === 'multi' || parsedHeader.breaking)
  );
  const tier = isTier2 ? 2 : 1;

  if (!body || !body.trim()) {
    errors.push({
      code: 'body-missing',
      message: 'Commit body is required and must be separated by blank lines.',
      hint: 'Add a `Why: <motivation/root cause>` paragraph.',
    });
  } else if (!/^Why:\s+\S+/.test(body.split('\n')[0] ?? '')) {
    errors.push({
      code: 'body-why-missing',
      message: 'First body line must start with `Why: <motivation or root cause>`.',
      hint: 'Explain why this change is needed on the first line of the body.',
    });
  }
  validateTrailers(trailers, parsedHeader, isTier2, errors);
  return { valid: errors.length === 0, exempted: false, tier, header, parsedHeader, body, trailers, errors };
}

/**
 * Format validation result into a concise report with paste-ready template on error.
 * @param {ReturnType<typeof validateCommitMessage>} result
 */
export function formatValidationReport(result) {
  if (result.valid) {
    return result.exempted
      ? `Commit message valid (exempted): ${result.header}`
      : `Commit message valid (Tier ${result.tier}): ${result.header}`;
  }
  const lines = [
    `Commit message failed validation (${result.errors.length} error${result.errors.length === 1 ? '' : 's'}, Tier ${result.tier}):`,
    '',
  ];
  for (const err of result.errors) {
    lines.push(`- [${err.code}] ${err.message}`);
    if (err.hint) lines.push(`  Hint: ${err.hint}`);
  }
  lines.push('', result.tier === 2 ? 'Tier 2 template:' : 'Tier 1 template:');
  lines.push(result.tier === 2 ? '  feat(tooling): <imperative lowercase summary>' : '  fix(tooling): <imperative lowercase summary>');
  lines.push('', '  Why: <concise motivation or root cause>', '');
  if (result.tier === 2) lines.push('  Decision: [<kebab-key>] <architectural choice and rationale>');
  lines.push('  Verify: <command + observed result>');
  return lines.join('\n');
}

function runSelfTest() {
  const validCases = [
    'fix(tooling): handle empty commit message\n\nWhy: avoid crash on blank input\n\nVerify: node scripts/validate-commit-msg.mjs --self-test passed',
    'feat(contracts): add layer 0 schema validator\n\nWhy: enforce draft 2020-12 contracts\n\nDecision: [zero-dep-validator] implement subset validator without npm deps\nVerify: node --test packages/contracts/tests/*.test.ts passed',
    'chore(multi)!: switch mcp tool prefix\n\nWhy: retire legacy evo prefix\n\nScopes: mcp, cli\nBreaking: removes evo_* aliases\nSupersedes: abc1234 [legacy-alias] replaced by pcos_*\nVerify: n/a (self-test vector)',
  ];
  const invalidCases = [
    { msg: 'feat(unknown): bad scope\n\nWhy: test\n\nDecision: [k] ok\nVerify: ok', code: 'header-scope-invalid' },
    { msg: 'fix(tooling): trailing period.\n\nWhy: test\n\nVerify: ok', code: 'header-subject-period' },
    { msg: `fix(tooling): ${'a'.repeat(70)}\n\nWhy: test\n\nVerify: ok`, code: 'header-too-long' },
    { msg: 'fix(tooling): 非ASCII标题\n\nWhy: test\n\nVerify: ok', code: 'header-non-ascii' },
    { msg: 'fix(tooling): missing why\n\njust text\n\nVerify: ok', code: 'body-why-missing' },
    { msg: 'fix(tooling): placeholder verify\n\nWhy: test\n\nVerify: todo', code: 'trailer-verify-placeholder' },
    { msg: 'fix(tooling): forbidden model\n\nWhy: test\n\nModel: test-model\nVerify: ok', code: 'trailer-forbidden' },
    { msg: 'feat(contracts): missing tier2 trailer\n\nWhy: test\n\nVerify: ok', code: 'tier2-trailer-missing' },
  ];
  for (const msg of validCases) {
    const res = validateCommitMessage(msg);
    if (!res.valid) {
      throw new Error(`Expected valid commit, got errors: ${JSON.stringify(res.errors)}`);
    }
  }
  for (const { msg, code } of invalidCases) {
    const res = validateCommitMessage(msg);
    if (res.valid || !res.errors.some((e) => e.code === code)) {
      throw new Error(`Expected error "${code}", got: ${JSON.stringify(res.errors)}`);
    }
  }
  process.stdout.write(`validate-commit-msg --self-test passed (${validCases.length} valid, ${invalidCases.length} invalid).\n`);
}

function isMainModule(metaUrl) {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  let raw = '';
  if (args.includes('--stdin')) {
    raw = fs.readFileSync(0, 'utf8');
  } else if (args[0]) {
    raw = fs.readFileSync(path.resolve(args[0]), 'utf8');
  } else {
    process.stderr.write('Usage: node scripts/validate-commit-msg.mjs <file-path> | --stdin | --self-test\n');
    process.exit(1);
  }
  const result = validateCommitMessage(raw);
  const out = `${formatValidationReport(result)}\n`;
  if (result.valid) {
    process.stdout.write(out);
    process.exit(0);
  }
  process.stderr.write(out);
  process.exit(1);
}

if (isMainModule(import.meta.url)) {
  runCli();
}
