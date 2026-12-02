import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  matchesScope,
  renderBrief,
  renderKnowledgeLedger,
  renderScopedView,
} from './git-context-render.mjs';
import {
  ALLOWED_SCOPES,
  parseCommitMessage,
  validateCommitMessage,
} from './validate-commit-msg.mjs';

const ALLOWED_SCOPE_SET = new Set(ALLOWED_SCOPES);
const ARCH_VALUE_RE = /^\[([a-z0-9][a-z0-9-]{1,63})\]\s+(\S.*)$/;
const SUPERSEDES_VALUE_RE = /^(?:([0-9a-f]{7,40})\s+)?\[([a-z0-9][a-z0-9-]{1,63})\]\s+(\S.*)$/;

function runGit(cwd, args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
}

export function loadMilestoneTags(cwd) {
  let raw = '';
  try {
    raw = runGit(cwd, [
      'for-each-ref',
      '--sort=creatordate',
      '--format=%(refname:short)%00%(objecttype)%00%(creatordate:iso-strict)%00%(*objectname:short)%00%(objectname:short)%00%(contents)%1e',
      'refs/tags',
    ]);
  } catch {
    return { annotated: [], lightweight: [], all: [] };
  }
  const all = [];
  for (const record of raw.split('\x1e')) {
    const trimmed = record.replace(/^\n+/, '');
    if (!trimmed) continue;
    const parts = trimmed.split('\x00');
    const name = (parts[0] ?? '').trim();
    if (!name) continue;
    const objectType = (parts[1] ?? '').trim();
    all.push({
      name,
      objectType,
      isAnnotated: objectType === 'tag',
      date: (parts[2] ?? '').trim(),
      targetSha: (parts[3] ?? '').trim() || (parts[4] ?? '').trim(),
      body: parts.slice(5).join('\x00').trim(),
    });
  }
  return {
    annotated: all.filter((t) => t.isAnnotated),
    lightweight: all.filter((t) => !t.isAnnotated),
    all,
  };
}

function resolveCommitScopes(parsedHeader, trailers) {
  if (!parsedHeader?.scope) return [];
  if (parsedHeader.scope !== 'multi') return [parsedHeader.scope];
  const set = new Set();
  for (const st of trailers.filter((t) => t.key === 'Scopes')) {
    for (const part of st.value.split(',')) {
      const s = part.trim();
      if (s && s !== 'multi' && ALLOWED_SCOPE_SET.has(s)) set.add(s);
    }
  }
  return [...set];
}

export function loadCommitHistory(cwd, { range, filePath } = {}) {
  const args = ['log', '--reverse', '--format=%x1e%H%x00%h%x00%aI%x00%s%x00%b'];
  if (range) args.push(range);
  if (filePath) args.push('--', filePath);

  let raw = '';
  try {
    raw = runGit(cwd, args);
  } catch (err) {
    const stderr = String(err?.stderr ?? err?.message ?? '');
    if (!range && /does not have any commits yet|bad default revision 'HEAD'/i.test(stderr)) {
      return [];
    }
    throw err;
  }

  const commits = [];
  for (const record of raw.split('\x1e')) {
    if (!record) continue;
    const parts = record.split('\x00');
    if (parts.length < 4) continue;
    const sha = parts[0].trim();
    const shortSha = parts[1].trim();
    const date = parts[2].trim();
    const subject = parts[3].trim();
    const body = parts.slice(4).join('\x00').replace(/\n+$/, '');
    const fullMsg = body ? `${subject}\n\n${body}` : subject;
    const parsed = parseCommitMessage(fullMsg);
    const validation = validateCommitMessage(fullMsg);
    const parsedHeader = validation.parsedHeader;
    commits.push({
      sha,
      shortSha,
      date,
      subject,
      body,
      raw: fullMsg,
      header: parsed.header,
      parsedHeader,
      type: parsedHeader?.type ?? null,
      scope: parsedHeader?.scope ?? null,
      scopes: resolveCommitScopes(parsedHeader, parsed.trailers),
      trailers: parsed.trailers,
      validation,
    });
  }
  return commits;
}

function applySupersession(commit, trailer, pools) {
  const m = trailer.value.match(SUPERSEDES_VALUE_RE);
  if (!m) return null;
  const [, refSha, key, reason] = m;
  const supInfo = {
    sha: commit.sha,
    shortSha: commit.shortSha,
    date: commit.date,
    refSha: refSha ?? null,
    key,
    reason: reason.trim(),
  };
  const keyMatches = [...pools.invariants, ...pools.decisions, ...pools.rejected].filter(
    (e) => e.active && e.key === key
  );
  let targets = keyMatches;
  if (refSha) {
    const shaMatches = keyMatches.filter((e) => e.sha.startsWith(refSha));
    if (shaMatches.length > 0) targets = shaMatches;
  }
  for (const entry of targets) {
    entry.active = false;
    entry.supersededBy = {
      sha: commit.sha,
      shortSha: commit.shortSha,
      key,
      reason: reason.trim(),
    };
  }
  return supInfo;
}

export function computeKnowledgeState(commits) {
  const pools = { invariants: [], decisions: [], rejected: [] };
  const supersessions = [];

  for (const commit of commits) {
    const baseScope = commit.scope ?? 'unknown';
    const baseScopes = commit.scopes.length > 0 ? commit.scopes : [baseScope];

    for (const trailer of commit.trailers) {
      if (trailer.key !== 'Supersedes') continue;
      const sup = applySupersession(commit, trailer, pools);
      if (sup) supersessions.push(sup);
    }

    for (const trailer of commit.trailers) {
      if (trailer.key !== 'Invariant' && trailer.key !== 'Decision' && trailer.key !== 'Rejected') continue;
      const m = trailer.value.match(ARCH_VALUE_RE);
      if (!m) continue;
      const entry = {
        kind: trailer.key,
        key: m[1],
        text: m[2].trim(),
        sha: commit.sha,
        shortSha: commit.shortSha,
        date: commit.date,
        scope: baseScope,
        scopes: baseScopes,
        active: true,
        supersededBy: null,
      };
      if (trailer.key === 'Invariant') pools.invariants.push(entry);
      else if (trailer.key === 'Decision') pools.decisions.push(entry);
      else pools.rejected.push(entry);
    }
  }
  return { ...pools, supersessions };
}

function isAncestorCommit(cwd, ancestorRef, descendantSha) {
  try {
    const resolved = runGit(cwd, ['rev-parse', '--verify', `${ancestorRef}^{commit}`]).trim();
    if (!resolved || resolved === descendantSha) return false;
    execFileSync('git', ['merge-base', '--is-ancestor', resolved, descendantSha], { cwd, stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

export function lintHistory(cwd, range) {
  const commits = loadCommitHistory(cwd, { range });
  const failures = [];
  for (const commit of commits) {
    const commitErrors = [...commit.validation.errors];
    for (const trailer of commit.trailers) {
      if (trailer.key !== 'Supersedes') continue;
      const m = trailer.value.match(SUPERSEDES_VALUE_RE);
      if (m?.[1] && !isAncestorCommit(cwd, m[1], commit.sha)) {
        commitErrors.push({
          code: 'supersedes-invalid-sha',
          message: `Supersedes SHA "${m[1]}" does not resolve to an ancestor of ${commit.shortSha}.`,
          hint: 'Reference a valid ancestor commit SHA or omit the SHA.',
        });
      }
    }
    if (commitErrors.length > 0) {
      failures.push({ sha: commit.sha, shortSha: commit.shortSha, header: commit.header, errors: commitErrors });
    }
  }
  return { ok: failures.length === 0, totalCommits: commits.length, failures };
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'brief',
    budget: 8000,
    limit: 25,
    scope: null,
    filePath: null,
    includeSuperseded: false,
    range: undefined,
    json: false,
    cwd: process.cwd(),
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--brief') opts.mode = 'brief';
    else if (arg === '--budget' && argv[i + 1]) opts.budget = Number(argv[++i]);
    else if (arg === '--limit' && argv[i + 1]) opts.limit = Number(argv[++i]);
    else if (arg === '--scope' && argv[i + 1]) { opts.scope = argv[++i]; opts.mode = 'scope'; }
    else if (arg === '--path' && argv[i + 1]) { opts.filePath = argv[++i]; opts.mode = 'path'; }
    else if (arg === '--invariants') opts.mode = 'invariants';
    else if (arg === '--decisions') opts.mode = 'decisions';
    else if (arg === '--include-superseded') opts.includeSuperseded = true;
    else if (arg === '--lint-history') {
      opts.mode = 'lint-history';
      if (argv[i + 1] && !argv[i + 1].startsWith('--')) opts.range = argv[++i];
    } else if (arg === '--json') opts.json = true;
    else if (arg === '--cwd' && argv[i + 1]) opts.cwd = path.resolve(argv[++i]);
  }
  return opts;
}

function runCli() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.mode === 'lint-history') {
    const result = lintHistory(opts.cwd, opts.range);
    if (opts.json) process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    else if (result.ok) process.stdout.write(`History lint passed (${result.totalCommits} commits checked).\n`);
    else {
      const lines = [`History lint failed (${result.failures.length}/${result.totalCommits} commits invalid):`];
      for (const f of result.failures) {
        lines.push(`- ${f.shortSha} ${f.header}`);
        for (const e of f.errors) lines.push(`  [${e.code}] ${e.message}`);
      }
      process.stderr.write(`${lines.join('\n')}\n`);
    }
    process.exit(result.ok ? 0 : 1);
  }

  const tags = loadMilestoneTags(opts.cwd);
  const commits = loadCommitHistory(opts.cwd, { filePath: opts.mode === 'path' ? opts.filePath : undefined });
  const knowledge = computeKnowledgeState(opts.mode === 'path' ? loadCommitHistory(opts.cwd) : commits);
  const data = { tags, commits, knowledge, cwd: opts.cwd };

  if (opts.mode === 'invariants' || opts.mode === 'decisions') {
    if (opts.json) {
      const source = opts.mode === 'decisions' ? knowledge.decisions : knowledge.invariants;
      const items = source.filter((e) => (opts.includeSuperseded || e.active) && (!opts.scope || matchesScope(e, opts.scope)));
      process.stdout.write(`${JSON.stringify({ kind: opts.mode, items }, null, 2)}\n`);
    } else {
      process.stdout.write(`${renderKnowledgeLedger(data, { kind: opts.mode, scope: opts.scope, includeSuperseded: opts.includeSuperseded })}\n`);
    }
    return;
  }

  if (opts.mode === 'scope' || opts.mode === 'path') {
    if (opts.json) {
      const filteredCommits = opts.scope ? commits.filter((c) => matchesScope(c, opts.scope)) : commits;
      process.stdout.write(`${JSON.stringify({ scope: opts.scope, filePath: opts.filePath, commits: filteredCommits, knowledge }, null, 2)}\n`);
    } else {
      process.stdout.write(`${renderScopedView(data, { scope: opts.scope, filePath: opts.filePath })}\n`);
    }
    return;
  }

  process.stdout.write(
    opts.json
      ? `${JSON.stringify({ tags, commitsCount: commits.length, knowledge }, null, 2)}\n`
      : `${renderBrief(data, { budget: opts.budget, limit: opts.limit })}\n`
  );
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) runCli();
