export function matchesScope(entryOrCommit, scope) {
  if (!scope) return true;
  if (entryOrCommit.scope === scope) return true;
  return Array.isArray(entryOrCommit.scopes) && entryOrCommit.scopes.includes(scope);
}

function shortDate(iso) {
  return String(iso ?? '').slice(0, 10) || 'unknown';
}

function groupByScope(entries) {
  const map = new Map();
  for (const entry of entries) {
    const key = entry.scope || 'unknown';
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(entry);
  }
  return map;
}

function findCommitsSinceLatestTag(commits, latestTag) {
  if (!latestTag) return commits;
  const idx = commits.findIndex(
    (c) => c.shortSha === latestTag.targetSha || c.sha.startsWith(latestTag.targetSha)
  );
  return idx === -1 ? commits : commits.slice(idx + 1);
}

function assembleBriefText(parts) {
  const sections = [parts.statsLines.join('\n')];
  const milestone = ['## Milestone Epochs', ...parts.earlierTagLines, ...parts.latestTagLines];
  sections.push(milestone.join('\n'));

  const commitsHeader = parts.latestTag
    ? `## Commits Since ${parts.latestTag.name} (${parts.commitsSinceTagCount} total)`
    : `## Recent Commits (${parts.commitsSinceTagCount} total)`;
  const commitSec = [commitsHeader];
  if (parts.commitLines.length === 0 && parts.omittedCommitsCount === 0) {
    commitSec.push('- (none)');
  } else {
    commitSec.push(...parts.commitLines);
    if (parts.omittedCommitsCount > 0) {
      commitSec.push(`- (... ${parts.omittedCommitsCount} earlier commits omitted)`);
    }
  }
  sections.push(commitSec.join('\n'));

  const invSec = [`## Active Invariants (${parts.activeInvCount} active, ${parts.retiredInvCount} retired)`];
  if (parts.invariantLines.length === 0 && parts.omittedInvariantsCount === 0) {
    invSec.push('- (none)');
  } else {
    invSec.push(...parts.invariantLines);
    if (parts.omittedInvariantsCount > 0) {
      invSec.push(`- (... ${parts.omittedInvariantsCount} invariants omitted for budget)`);
    }
  }
  sections.push(invSec.join('\n'));

  const decSec = [`## Recent Active Decisions (${parts.activeDecCount} active)`];
  if (parts.decisionLines.length === 0 && parts.omittedDecisionsCount === 0) {
    decSec.push('- (none)');
  } else {
    decSec.push(...parts.decisionLines);
    if (parts.omittedDecisionsCount > 0) {
      decSec.push(`- (... ${parts.omittedDecisionsCount} older active decisions omitted)`);
    }
  }
  sections.push(decSec.join('\n'));
  sections.push(parts.footerLines.join('\n'));
  return sections.join('\n\n');
}

function trimBriefToBudget(parts, budget) {
  let output = assembleBriefText(parts);
  while (output.length > budget && parts.decisionLines.length > 0) {
    parts.decisionLines.pop();
    parts.omittedDecisionsCount += 1;
    output = assembleBriefText(parts);
  }
  while (output.length > budget && parts.commitLines.length > 0) {
    parts.commitLines.pop();
    parts.omittedCommitsCount += 1;
    output = assembleBriefText(parts);
  }
  while (output.length > budget && parts.earlierTagLines.length > 0) {
    parts.earlierTagLines.shift();
    output = assembleBriefText(parts);
  }
  while (output.length > budget && parts.invariantLines.length > 0) {
    const removed = parts.invariantLines.pop();
    if (removed && !removed.startsWith('### ')) {
      parts.omittedInvariantsCount += 1;
    }
    while (parts.invariantLines.length > 0 && parts.invariantLines[parts.invariantLines.length - 1].startsWith('### ')) {
      parts.invariantLines.pop();
    }
    output = assembleBriefText(parts);
  }
  while (output.length > budget && parts.latestTagLines.length > 2) {
    parts.latestTagLines.pop();
    output = assembleBriefText(parts);
  }
  return output.length > budget ? output.slice(0, budget) : output;
}

/**
 * Render the compact, budget-enforced repository brief (default budget 8000 chars).
 */
export function renderBrief(data, opts = {}) {
  const budget = Number.isFinite(opts.budget) && opts.budget > 0 ? opts.budget : 8000;
  const limit = Number.isFinite(opts.limit) && opts.limit > 0 ? opts.limit : 25;
  const { tags, commits, knowledge } = data;
  const annotatedTags = tags.annotated;
  const latestTag = annotatedTags.length > 0 ? annotatedTags[annotatedTags.length - 1] : null;
  const earlierTags = annotatedTags.length > 1 ? annotatedTags.slice(0, -1) : [];

  const activeInvariants = knowledge.invariants.filter((i) => i.active);
  const retiredInvariants = knowledge.invariants.filter((i) => !i.active);
  const activeDecisions = knowledge.decisions.filter((d) => d.active);
  const activeRejected = knowledge.rejected.filter((r) => r.active);
  const commitsSinceTag = findCommitsSinceLatestTag(commits, latestTag);
  const cappedCommits = commitsSinceTag.slice(-limit).reverse();

  const invariantLines = [];
  if (activeInvariants.length === 0) {
    invariantLines.push('- (none)');
  } else {
    for (const [scopeName, list] of groupByScope(activeInvariants).entries()) {
      invariantLines.push(`### ${scopeName}`);
      for (const inv of list) invariantLines.push(`- [${inv.key}] ${inv.text} (${inv.shortSha})`);
    }
  }

  const parts = {
    latestTag,
    commitsSinceTagCount: commitsSinceTag.length,
    activeInvCount: activeInvariants.length,
    retiredInvCount: retiredInvariants.length,
    activeDecCount: activeDecisions.length,
    statsLines: [
      '# Git Context Brief',
      '',
      '## Repo Stats',
      `- Commits: ${commits.length} | Annotated Milestone Tags: ${annotatedTags.length} | Active Invariants: ${activeInvariants.length} (${retiredInvariants.length} retired) | Active Decisions: ${activeDecisions.length} | Rejected: ${activeRejected.length}`,
    ],
    earlierTagLines: earlierTags.map((t) => {
      const firstLine = t.body.split('\n').find((l) => l.trim().length > 0) ?? '(no summary)';
      return `- ${t.name} (${shortDate(t.date)}, ${t.targetSha}): ${firstLine}`;
    }),
    latestTagLines: latestTag
      ? [
          `### Latest Milestone: ${latestTag.name} (${shortDate(latestTag.date)}, ${latestTag.targetSha})`,
          ...(latestTag.body ? latestTag.body.split('\n') : ['(no tag message)']),
        ]
      : ['- (no annotated milestone tags yet)'],
    commitLines: cappedCommits.map((c) => `- ${c.shortSha} (${shortDate(c.date)}) ${c.header}`),
    omittedCommitsCount: Math.max(0, commitsSinceTag.length - cappedCommits.length),
    invariantLines,
    omittedInvariantsCount: 0,
    decisionLines: [...activeDecisions].reverse().map((d) => `- [${d.key}] (${d.scope}, ${d.shortSha}) ${d.text}`),
    omittedDecisionsCount: 0,
    footerLines: [
      '## Drill-Down Commands',
      '- `node scripts/git-context.mjs --scope <scope>` — scope-filtered commits and knowledge',
      '- `node scripts/git-context.mjs --path <relPath>` — path-filtered history and invariants',
      '- `node scripts/git-context.mjs --invariants [--include-superseded]` — invariant ledger',
      '- `node scripts/git-context.mjs --decisions [--include-superseded]` — decision ledger',
      '- `node scripts/git-context.mjs --lint-history [range]` — protocol compliance lint',
    ],
  };

  return trimBriefToBudget(parts, budget);
}

/**
 * Render scope-filtered or path-filtered view.
 */
export function renderScopedView(data, opts = {}) {
  const { scope, filePath } = opts;
  const { commits, knowledge } = data;
  const filteredCommits = scope ? commits.filter((c) => matchesScope(c, scope)) : commits;
  const commitScopes = new Set(filteredCommits.flatMap((c) => c.scopes));

  const filterFn = scope
    ? (e) => matchesScope(e, scope)
    : filePath
      ? (e) => filteredCommits.some((c) => c.sha === e.sha) || e.scopes.some((s) => commitScopes.has(s))
      : () => true;

  const activeInvariants = knowledge.invariants.filter((e) => e.active && filterFn(e));
  const activeDecisions = knowledge.decisions.filter((e) => e.active && filterFn(e));
  const activeRejected = knowledge.rejected.filter((e) => e.active && filterFn(e));

  const title = scope && filePath
    ? `# Scoped Git View: scope=${scope}, path=${filePath}`
    : scope
      ? `# Scoped Git View: ${scope}`
      : `# Path Git View: ${filePath}`;
  const lines = [title, '', `## Matching Commits (${filteredCommits.length})`];
  if (filteredCommits.length === 0) {
    lines.push('- (none)');
  } else {
    for (const c of [...filteredCommits].reverse()) {
      lines.push(`- ${c.shortSha} (${shortDate(c.date)}) ${c.header}`);
      for (const t of c.trailers) lines.push(`  ${t.key}: ${t.value}`);
    }
  }
  const pushSection = (heading, items) => {
    lines.push('', `## ${heading} (${items.length})`);
    if (items.length === 0) lines.push('- (none)');
    else for (const it of items) lines.push(`- [${it.key}] (${it.scope}, ${it.shortSha}) ${it.text}`);
  };
  pushSection('Active Invariants', activeInvariants);
  pushSection('Active Decisions', [...activeDecisions].reverse());
  pushSection('Rejected Alternatives', [...activeRejected].reverse());
  return lines.join('\n');
}

/**
 * Render full invariants or decisions ledger.
 */
export function renderKnowledgeLedger(data, opts = {}) {
  const { kind = 'invariants', scope = null, includeSuperseded = false } = opts;
  const source = kind === 'decisions' ? data.knowledge.decisions : data.knowledge.invariants;
  const filtered = source.filter(
    (entry) => (includeSuperseded || entry.active) && (!scope || matchesScope(entry, scope))
  );
  const label = kind === 'decisions' ? 'Decisions' : 'Invariants';
  const lines = [
    `# ${label} Ledger${scope ? ` (scope: ${scope})` : ''}${includeSuperseded ? ' [including superseded]' : ''}`,
    '',
  ];
  if (filtered.length === 0) {
    lines.push('- (none)');
    return lines.join('\n');
  }
  for (const entry of [...filtered].reverse()) {
    const status = entry.active
      ? 'ACTIVE'
      : `SUPERSEDED by ${entry.supersededBy?.shortSha ?? 'unknown'} (${entry.supersededBy?.reason ?? ''})`;
    lines.push(`- [${entry.key}] (${entry.scope}, ${entry.shortSha}, ${shortDate(entry.date)}) [${status}] ${entry.text}`);
  }
  return lines.join('\n');
}
