import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { InstallProfile, LocalBinding, MountEntry } from '@pcos/contracts';
import type { HealthScoreReport } from '@pcos/curator';
import { PUBLIC_PII_RULES, STRONG_PREFIX_SECRET_RULES, isReservedPublicEmail, isValidCnResidentId, scrubLocalUserPaths } from '@pcos/gatekeeper';
import { resolveInstallProfile, type ResolvedMount } from '@pcos/palace-fs';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

export type OptionalLayerStatus = 'present' | 'missing' | 'skipped_by_profile';
export interface OptionalLayersReport {
  readonly obsidian: { readonly layer: 'layer-b'; readonly status: OptionalLayerStatus };
  readonly cataloging_assets: { readonly layer: 'layer-c'; readonly status: OptionalLayerStatus };
}
interface ScrubberContext {
  readonly scrub: (text: string) => string; readonly scrubRef: (ref: string) => string;
  readonly scrubDocKey: (docKey: string) => string; readonly anonymizeMountId: (mountId: string) => string;
}
interface ScrubberInput {
  readonly palaceRoot: string; readonly manifestPalaceId: string; readonly manifestMounts?: readonly MountEntry[];
  readonly localBinding: LocalBinding | null; readonly mounts: readonly ResolvedMount[]; readonly health: HealthScoreReport;
}

const MAX_DETAIL_LINES = 20;
const PROTECTED_TOKEN_SPLIT_RE = /(<[A-Z0-9_:-]+>|\bmount-\d+\b)/g;
const QUALIFIED_MOUNT_REF_RE = /^([a-z0-9][a-z0-9-]{1,63}):[a-z0-9][a-z0-9._-]{1,127}(?:#[a-z0-9._-]+)?$/;
const RESERVED_REF_SCHEMES = new Set(['ring0', 'http', 'https', 'file', 'local', 'feishu', 'gdrive', 'mailto', 'obsidian', 'cursor', 'vscode']);
const PRIVATE_KEY_BLOCK_RE = new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE${' '}KEY-----`, 'g');
export const ISSUE_REPORT_PATH_CATCHALL_REGEXES = {
  taggedFileUri: /file:\/\/\/<[A-Z0-9_:-]+>[^\s"'`<>|)]*/gi,
  fileUri: /file:\/\/[^\s"'`<>|)]+/gi,
  taggedSubpath: /<(?:USER_HOME|PALACE_ROOT|LOCAL_BINDING_PATH|TMP_DIR)>(?:[\\/]|%2[Ff]|%5[Cc])[^\s"'`<>|)]+/g,
  uncPath: /(?:\\\\|(?<!:)\/\/)[^\s"'`<>|/\\]+[\\/][^\s"'`<>|)]+/g,
  winDrivePath: /(?<![A-Za-z0-9_])[A-Za-z]:(?:\\|\/(?!\/))[^\s"'`<>|)]+/g,
  posixSysPath: new RegExp(`(?<![A-Za-z0-9_:])\\/(?:home|Us${'ers'}|root|tmp|var|private|mnt|Volumes|opt|srv|etc)\\/[^\\s"'\`<>|)]+`, 'g'),
  encodedWinDrive: /[A-Za-z]%3A(?:%5C|%2F)[^\s"'`<>|)&]+/gi,
  encodedUnc: /%5C%5C[^\s"'`<>|)&%]+%5C[^\s"'`<>|)&]+/gi,
  encodedPosixSys: new RegExp(`(?<![A-Za-z0-9_])%2F(?:home|Us${'ers'}|root|tmp|var|private|mnt|Volumes|opt|srv|etc)%2F[^\\s"'\`<>|)&]+`, 'gi'),
} as const;
const REDACTED_PATH_TAGS = new Set(['<REDACTED_PATH>', '<REDACTED_UNC_PATH>', '<REDACTED_FILE_URI>']);
const NEW_REF_HEAD_RE = /^(?:[A-Za-z][A-Za-z0-9+.-]*:\/\/|[A-Za-z]:[\\/]|\\\\|<[A-Z0-9_:-]+>)/;
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const boundedRe = (token: string, flags: string): RegExp => new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(token)}(?![A-Za-z0-9_-])`, flags);
const sortByLenDesc = (values: Iterable<string>): string[] => [...values].sort((a, b) => b.length - a.length);

/** Resolve CLI package version from bundle root or relative `package.json`. */
export function resolveCliPackageVersion(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT']?.trim();
  const candidates = [
    ...(envRoot ? [path.join(envRoot, 'package.json')] : []),
    fileURLToPath(new URL('../../package.json', import.meta.url)),
    fileURLToPath(new URL('../../../../package.json', import.meta.url)),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch { /* Try next candidate manifest. */ }
  }
  return 'unknown';
}

/** Evaluate optional Layer B/C presence based on `.pcos/local.yaml` `install_profile`. */
export function evaluateOptionalLayers(
  palaceRoot: string,
  localBinding?: LocalBinding | null
): { readonly installProfile: InstallProfile; readonly optionalLayers: OptionalLayersReport } {
  const installProfile = resolveInstallProfile(localBinding);
  const obsidianStatus: OptionalLayerStatus =
    installProfile === 'core' ? 'skipped_by_profile' : fs.existsSync(path.join(palaceRoot, '.obsidian')) ? 'present' : 'missing';
  let assetsStatus: OptionalLayerStatus = 'skipped_by_profile';
  if (installProfile === 'full') {
    const rawAssets = localBinding?.bindings?.['ASSETS_ROOT'];
    const assetsRoot = rawAssets ? path.resolve(palaceRoot, rawAssets) : path.join(palaceRoot, '.pcos', 'assets');
    assetsStatus = fs.existsSync(path.join(assetsRoot, 'manifest.yaml')) ? 'present' : 'missing';
  }
  return {
    installProfile,
    optionalLayers: {
      obsidian: { layer: 'layer-b', status: obsidianStatus },
      cataloging_assets: { layer: 'layer-c', status: assetsStatus },
    },
  };
}

export function collectOptionalLayerWarnings(installProfile: InstallProfile, layers: OptionalLayersReport): string[] {
  const warnings: string[] = [];
  if (layers.obsidian.status === 'missing') warnings.push(`Optional Layer B (.obsidian/) is missing for install_profile "${installProfile}"`);
  if (layers.cataloging_assets.status === 'missing') warnings.push(`Optional Layer C (ASSETS_ROOT/manifest.yaml) is missing for install_profile "${installProfile}"`);
  return warnings;
}

function collectMountMap(
  mounts: readonly ResolvedMount[],
  manifestMounts: readonly MountEntry[] | undefined,
  health: HealthScoreReport
): Map<string, string> {
  const ids = new Set<string>();
  const addId = (id: string | undefined) => {
    if (id && !RESERVED_REF_SCHEMES.has(id.toLowerCase())) ids.add(id);
  };
  const addRefPrefix = (ref: string) => {
    const m = QUALIFIED_MOUNT_REF_RE.exec(ref.trim());
    if (m?.[1]) addId(m[1]);
  };
  mounts.forEach((m) => addId(m.id));
  (manifestMounts ?? []).forEach((m) => addId(m.id));
  Object.keys(health.mount_stats ?? {}).forEach(addId);
  Object.keys(health.readonly_mount_stats ?? {}).forEach(addId);
  health.broken_link_details.forEach((d) => { addRefPrefix(d.src_doc_key); addRefPrefix(d.target_ref); });
  (health.cross_ring_dependencies ?? []).forEach((d) => { addRefPrefix(d.src_doc_key); addRefPrefix(d.target_ref); addId(d.target_mount_id); });
  return new Map([...ids].sort((a, b) => a.localeCompare(b)).map((id, i) => [id, `mount-${i + 1}`]));
}

function expandPathVariants(rawPath: string): string[] {
  const bases = new Set<string>([rawPath]);
  try { const real = fs.realpathSync.native(rawPath); if (real) bases.add(real); } catch { /* May not exist. */ }
  const variants = new Set<string>();
  for (const base of bases) {
    const trimmed = base.trim().replace(/[\\/]+$/, '');
    if (trimmed.length < 4 || /^[A-Za-z]:$/.test(trimmed)) continue;
    const [posix, win] = [trimmed.replace(/\\/g, '/'), trimmed.replace(/\//g, '\\')];
    for (const v of [trimmed, posix, win, win.replace(/\\/g, '\\\\'), encodeURI(posix), encodeURIComponent(posix), encodeURIComponent(win)]) {
      variants.add(v);
    }
    if (path.isAbsolute(trimmed)) {
      try { const href = pathToFileURL(trimmed).href.replace(/\/$/, ''); variants.add(href); variants.add(`${href}/`); } catch { /* Skip. */ }
    }
  }
  return [...variants].filter((v) => v.length >= 4);
}

function collectPathEntries(
  palaceRoot: string,
  localBinding: LocalBinding | null,
  mounts: readonly ResolvedMount[]
): Array<{ readonly needle: string; readonly token: string }> {
  const pairs: Array<readonly [string, string]> = [[palaceRoot, '<PALACE_ROOT>'], [os.homedir(), '<USER_HOME>'], [os.tmpdir(), '<TMP_DIR>']];
  for (const v of Object.values(localBinding?.bindings ?? {})) {
    if (v) pairs.push([v, '<LOCAL_BINDING_PATH>'], [path.resolve(palaceRoot, v), '<LOCAL_BINDING_PATH>']);
  }
  for (const v of [...Object.values(localBinding?.repo_roots ?? {}), ...Object.values(localBinding?.host_targets ?? {})]) {
    if (v) pairs.push([v, '<LOCAL_BINDING_PATH>']);
  }
  mounts.forEach((m) => { if (m.id !== 'ring0' && m.root_path) pairs.push([m.root_path, '<LOCAL_BINDING_PATH>']); });
  const seen = new Set<string>();
  const out: Array<{ readonly needle: string; readonly token: string }> = [];
  for (const [raw, token] of pairs) {
    for (const needle of expandPathVariants(raw)) {
      const key = needle.toLowerCase();
      if (!seen.has(key)) { seen.add(key); out.push({ needle, token }); }
    }
  }
  return out.sort((a, b) => b.needle.length - a.needle.length);
}

interface IdentityPass {
  readonly re: RegExp;
  readonly replace: (match: string) => string;
}

function collectIdentityPasses(
  manifestPalaceId: string,
  manifestMounts: readonly MountEntry[] | undefined,
  localBinding: LocalBinding | null,
  mountMap: ReadonlyMap<string, string>,
  env: NodeJS.ProcessEnv = process.env
): IdentityPass[] {
  const filterTokens = (vals: readonly (string | undefined)[]): Set<string> =>
    new Set(vals.map((v) => v?.trim() ?? '').filter((v) => v.length >= 2));
  let osUser: string | undefined;
  try { osUser = os.userInfo().username; } catch { /* Minimal containers may omit /etc/passwd. */ }
  const users = filterTokens([osUser, env['USERNAME'], env['USER'], env['LOGNAME']]);
  const machineId = localBinding?.machine_id && localBinding.machine_id !== 'local-machine' ? localBinding.machine_id : undefined;
  const hosts = filterTokens([os.hostname(), env['COMPUTERNAME'], env['HOSTNAME'], machineId]);
  const manifestBindingKeys = (manifestMounts ?? []).map((m) => ('local_binding_key' in m ? m.local_binding_key : undefined));
  const manifestRepoIds = (manifestMounts ?? []).flatMap((m) => m.repo_ids ?? []);
  const bindingKeys = filterTokens([
    ...Object.keys(localBinding?.bindings ?? {}).filter((k) => k !== 'ASSETS_ROOT'),
    ...manifestBindingKeys.filter((k) => k !== 'ASSETS_ROOT'),
  ]);
  const privateIds = filterTokens([
    manifestPalaceId !== 'my-personal-palace' ? manifestPalaceId : undefined,
    ...Object.keys(localBinding?.repo_roots ?? {}),
    ...manifestRepoIds,
  ]);
  const passes: IdentityPass[] = [];
  if (mountMap.size > 0) {
    const alts = sortByLenDesc(mountMap.keys()).map(escapeRegExp).join('|');
    passes.push({ re: new RegExp(`(?<![A-Za-z0-9_-])(?:${alts})(?![A-Za-z0-9_-])`, 'g'), replace: (m) => mountMap.get(m) ?? m });
  }
  sortByLenDesc(users).forEach((u) => passes.push({ re: boundedRe(u, 'gi'), replace: () => '<USER>' }));
  sortByLenDesc(hosts).forEach((h) => passes.push({ re: boundedRe(h, 'gi'), replace: () => '<HOSTNAME>' }));
  sortByLenDesc(bindingKeys).forEach((k) => passes.push({ re: boundedRe(k, 'g'), replace: () => '<REDACTED_KEY>' }));
  sortByLenDesc(privateIds).forEach((id) => passes.push({ re: boundedRe(id, 'g'), replace: () => '<REDACTED_ID>' }));
  return passes;
}

function applySecretAndPiiRedaction(text: string): string {
  let out = text.replace(PRIVATE_KEY_BLOCK_RE, '<REDACTED:secret-private-key-block>');
  for (const rule of STRONG_PREFIX_SECRET_RULES) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
    out = out.replace(new RegExp(rule.pattern.source, flags), `<REDACTED:${rule.id}>`);
  }
  for (const rule of PUBLIC_PII_RULES) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
    out = out.replace(new RegExp(rule.pattern.source, flags), (match) => {
      if (rule.id === 'pii-email' && isReservedPublicEmail(match)) return match;
      if (rule.id === 'pii-cn-id-18' && !isValidCnResidentId(match)) return match;
      return `<REDACTED:${rule.id}>`;
    });
  }
  return out;
}

function isSpacedPathContinuation(token: string, greedyDirWords: boolean): boolean {
  if (!token || token.includes('@') || NEW_REF_HEAD_RE.test(token) || ISSUE_REPORT_PATH_CATCHALL_REGEXES.posixSysPath.test(token)) {
    ISSUE_REPORT_PATH_CATCHALL_REGEXES.posixSysPath.lastIndex = 0;
    return false;
  }
  if (greedyDirWords) return true;
  return token.includes('\\') || token.includes('/') || /\.[A-Za-z0-9]{1,8}[),.;]*$/.test(token);
}

function collapseSpacedPathContinuations(text: string, greedyDirWords: boolean): string {
  const parts = text.split(/([ \t]+)/);
  const out: string[] = [];
  let i = 0;
  while (i < parts.length) {
    const cur = parts[i]!;
    out.push(cur);
    if (REDACTED_PATH_TAGS.has(cur)) {
      while (i + 2 < parts.length && /^[ \t]+$/.test(parts[i + 1]!) && isSpacedPathContinuation(parts[i + 2]!, greedyDirWords)) {
        i += 2;
      }
    }
    i += 1;
  }
  return out.join('');
}

function applyPathCatchAll(text: string, greedyDirWords: boolean): string {
  const r = ISSUE_REPORT_PATH_CATCHALL_REGEXES;
  const replaced = scrubLocalUserPaths(text)
    .replace(r.taggedFileUri, '<REDACTED_FILE_URI>')
    .replace(r.fileUri, '<REDACTED_FILE_URI>')
    .replace(r.taggedSubpath, '<REDACTED_PATH>')
    .replace(r.uncPath, '<REDACTED_UNC_PATH>')
    .replace(r.winDrivePath, '<REDACTED_PATH>')
    .replace(r.posixSysPath, '<REDACTED_PATH>')
    .replace(r.encodedUnc, '<REDACTED_UNC_PATH>')
    .replace(r.encodedWinDrive, '<REDACTED_PATH>')
    .replace(r.encodedPosixSys, '<REDACTED_PATH>');
  return collapseSpacedPathContinuations(replaced, greedyDirWords);
}

function applyProtectedPass(text: string, pass: IdentityPass): string {
  return text
    .split(PROTECTED_TOKEN_SPLIT_RE)
    .map((part, idx) => (idx % 2 === 1 ? part : part.replace(pass.re, pass.replace)))
    .join('');
}

function createIssueReportScrubber(input: ScrubberInput): ScrubberContext {
  const mountMap = collectMountMap(input.mounts, input.manifestMounts, input.health);
  const pathEntries = collectPathEntries(input.palaceRoot, input.localBinding, input.mounts);
  const identityPasses = collectIdentityPasses(input.manifestPalaceId, input.manifestMounts, input.localBinding, mountMap);
  const anonymizeMountId = (id: string): string => (id === 'ring0' ? 'ring0' : (mountMap.get(id) ?? 'mount-x'));
  const runScrub = (raw: string, greedyDirWords: boolean): string => {
    if (!raw) return '';
    let out = applySecretAndPiiRedaction(raw);
    for (const entry of pathEntries) out = out.replace(new RegExp(escapeRegExp(entry.needle), 'gi'), entry.token);
    out = applyPathCatchAll(out, greedyDirWords);
    return identityPasses.reduce((acc, pass) => applyProtectedPass(acc, pass), out);
  };
  const scrub = (raw: string): string => runScrub(raw, false);
  const scrubRef = (ref: string): string => runScrub(ref, true);
  const scrubDocKey = (docKey: string): string => {
    const idx = docKey.indexOf(':');
    return idx <= 0 ? scrub(docKey) : `${anonymizeMountId(docKey.slice(0, idx))}:${scrub(docKey.slice(idx + 1))}`;
  };
  return { scrub, scrubRef, scrubDocKey, anonymizeMountId };
}

function remapStatsRecord<T>(
  src: Readonly<Record<string, T>> | undefined,
  anonymize: (id: string) => string,
  pick: (st: T) => Record<string, unknown>
): Record<string, unknown> | undefined {
  if (!src) return undefined;
  return Object.fromEntries(
    Object.entries(src)
      .sort(([a], [b]) => anonymize(a).localeCompare(anonymize(b), undefined, { numeric: true }))
      .map(([id, st]) => [anonymize(id), pick(st)])
  );
}

function sanitizeHealthReport(
  health: HealthScoreReport,
  scrubber: ScrubberContext,
  docCounts?: { readonly total_docs: number; readonly palace_docs: number; readonly kit_docs: number }
): Record<string, unknown> {
  const totalDocs = docCounts?.total_docs ?? health.total_docs;
  const palaceDocs = docCounts?.palace_docs ?? totalDocs;
  const kitDocs = docCounts?.kit_docs ?? 0;
  const mountStats = remapStatsRecord(health.mount_stats, scrubber.anonymizeMountId, (st) => ({
    ring: st.ring, mode: st.mode, total_docs: st.total_docs, broken_links: st.broken_links,
    duplicate_pairs: st.duplicate_pairs, decay_candidates: st.decay_candidates,
  }));
  const readonlyMountStats = remapStatsRecord(health.readonly_mount_stats, scrubber.anonymizeMountId, (st) => ({
    total_docs: st.total_docs, broken_links: st.broken_links,
    duplicate_pairs: st.duplicate_pairs, decay_candidates: st.decay_candidates,
  }));
  const brokenLinks = health.broken_link_details.map((d) => ({
    source: d.source ?? 'edge',
    src_doc_key: scrubber.scrubDocKey(d.src_doc_key),
    target_ref: scrubber.scrubRef(d.target_ref),
  }));
  const crossRingDeps = health.cross_ring_dependencies?.map((d) => ({
    src_doc_key: scrubber.scrubDocKey(d.src_doc_key), src_ring: d.src_ring,
    target_ref: scrubber.scrubRef(d.target_ref), target_mount_id: scrubber.anonymizeMountId(d.target_mount_id), target_ring: d.target_ring,
  }));
  return {
    score: health.score, total_docs: totalDocs, palace_docs: palaceDocs, kit_docs: kitDocs, active_docs: health.active_docs, inbox_backlog: health.inbox_backlog,
    broken_links: health.broken_links, stale_anchors: health.stale_anchors, decay_candidates: health.decay_candidates,
    duplicate_pairs: health.duplicate_pairs, summary_over_120_count: health.summary_over_120_count,
    ...(mountStats ? { mount_stats: mountStats } : {}),
    ...(readonlyMountStats ? { readonly_mount_stats: readonlyMountStats } : {}),
    broken_link_details: brokenLinks,
    ...(crossRingDeps ? { cross_ring_dependencies: crossRingDeps } : {}),
  };
}

function formatIssueReportMarkdown(input: {
  readonly environment: Record<string, unknown>; readonly optionalLayers: OptionalLayersReport;
  readonly sanitizedHealth: Record<string, unknown>; readonly sanitizedWarnings: readonly string[];
}): string {
  const broken = input.sanitizedHealth['broken_link_details'] as Array<{ source: string; src_doc_key: string; target_ref: string }>;
  const cross = (input.sanitizedHealth['cross_ring_dependencies'] as Array<{ src_doc_key: string; src_ring: string; target_ref: string; target_mount_id: string; target_ring: string }> | undefined) ?? [];
  const mountStats = (input.sanitizedHealth['mount_stats'] as Record<string, Record<string, unknown>> | undefined) ?? {};
  const roStats = (input.sanitizedHealth['readonly_mount_stats'] as Record<string, Record<string, unknown>> | undefined) ?? {};
  const metricKeys = ['score', 'total_docs', 'palace_docs', 'kit_docs', 'active_docs', 'inbox_backlog', 'broken_links', 'stale_anchors', 'decay_candidates', 'duplicate_pairs', 'summary_over_120_count'];
  const lines = [
    '# PalaceKernel Issue Report', '', '## Environment', '| Field | Value |', '| --- | --- |',
    ...Object.entries(input.environment).map(([k, v]) => `| ${k} | ${String(v)} |`),
    '', '## Optional Layers', '| Component | Layer | Status |', '| --- | --- | --- |',
    `| obsidian | ${input.optionalLayers.obsidian.layer} | ${input.optionalLayers.obsidian.status} |`,
    `| cataloging_assets | ${input.optionalLayers.cataloging_assets.layer} | ${input.optionalLayers.cataloging_assets.status} |`,
    '', '## Health Summary', '| Metric | Value |', '| --- | --- |',
    ...metricKeys.map((k) => `| ${k} | ${String(input.sanitizedHealth[k])} |`),
  ];
  if (Object.keys(mountStats).length > 0) {
    lines.push('', '## Mount Stats', '| Mount | Ring | Mode | Docs | Broken | Dups | Decay |', '| --- | --- | --- | --- | --- | --- | --- |');
    for (const [id, st] of Object.entries(mountStats)) {
      lines.push(`| ${id} | ${String(st['ring'])} | ${String(st['mode'])} | ${String(st['total_docs'])} | ${String(st['broken_links'])} | ${String(st['duplicate_pairs'])} | ${String(st['decay_candidates'])} |`);
    }
  }
  if (Object.keys(roStats).length > 0) {
    lines.push('', '## Readonly Mount Stats', '| Readonly Mount | Docs | Broken | Dups | Decay |', '| --- | --- | --- | --- | --- |');
    for (const [id, st] of Object.entries(roStats)) {
      lines.push(`| ${id} | ${String(st['total_docs'])} | ${String(st['broken_links'])} | ${String(st['duplicate_pairs'])} | ${String(st['decay_candidates'])} |`);
    }
  }
  lines.push('', '## Warnings', ...(input.sanitizedWarnings.length > 0 ? input.sanitizedWarnings.map((w) => `- ${w}`) : ['- none']));
  if (broken.length > 0) lines.push('', '## Broken Links', ...broken.slice(0, MAX_DETAIL_LINES).map((d) => `- [${d.source}] ${d.src_doc_key} -> ${d.target_ref}`));
  if (cross.length > 0) lines.push('', '## Cross-Ring Dependencies', ...cross.slice(0, MAX_DETAIL_LINES).map((d) => `- ${d.src_doc_key} (${d.src_ring}) -> ${d.target_ref} (${d.target_mount_id}/${d.target_ring})`));
  return lines.join('\n');
}

/** Build a zero-leak desensitized `--issue-report` outcome using explicit field whitelisting. */
export function buildIssueReportOutcome(input: ScrubberInput & {
  readonly docCounts?: { readonly total_docs: number; readonly palace_docs: number; readonly kit_docs: number };
  readonly installProfile: InstallProfile; readonly optionalLayers: OptionalLayersReport; readonly rawWarnings: readonly string[];
  readonly dbIsolated: boolean; readonly palaceDbExists: boolean; readonly telemetryDbExists: boolean;
}): CliCommandOutcome {
  const scrubber = createIssueReportScrubber(input);
  const sanitizedHealth = sanitizeHealthReport(input.health, scrubber, input.docCounts);
  const sanitizedWarnings = input.rawWarnings.map((w) => scrubber.scrub(w));
  const environment: Record<string, unknown> = {
    pcos_version: resolveCliPackageVersion(), node_version: process.version,
    platform: process.platform, arch: process.arch, install_profile: input.installProfile,
    db_isolated: input.dbIsolated, palace_db_exists: input.palaceDbExists, telemetry_db_exists: input.telemetryDbExists,
  };
  const markdown = formatIssueReportMarkdown({ environment, optionalLayers: input.optionalLayers, sanitizedHealth, sanitizedWarnings });
  return {
    ok: true, exitCode: CLI_EXIT_CODES.OK, command: 'pcos doctor', code: 'OK',
    data: {
      issue_report: true, redaction_applied: true, install_profile: input.installProfile,
      environment, optional_layers: input.optionalLayers, sanitized_health: sanitizedHealth,
      sanitized_warnings: sanitizedWarnings, markdown,
    },
    warnings: sanitizedWarnings,
    humanLines: [markdown],
  };
}
