import * as path from 'node:path';
import type { CodeAnchor } from '@pcos/contracts';
import {
  extractSymbolFingerprintAtCommit,
  extractSymbolFingerprintAtCommitAsync,
  readGitHeadSnapshot,
  readGitHeadSnapshotAsync,
  spawnGitAsync,
  spawnGitSync,
} from './git-diff-utils.js';
import { computeSignatureOnlyHash } from './signature-diff.js';
import type {
  BranchMismatchInfo,
  GitHeadSnapshot,
  GitProvenanceMatch,
  SymbolFingerprint,
  VerifyAnchorsOptions,
} from './types.js';

export interface BranchEvaluationResult {
  readonly mismatch: BranchMismatchInfo;
  readonly provenance?: GitProvenanceMatch;
}

const stripRefsHeads = (b: string) => (b.trim().startsWith('refs/heads/') ? b.trim().slice(11) : b.trim());

function prepareBranchCheck(anchorBranch: string | undefined, headSnap: GitHeadSnapshot): { expected: string; current: string } | null {
  const expectedRaw = anchorBranch?.trim();
  if (!expectedRaw) return null;
  const currentRaw = headSnap.branch?.trim();
  if (!currentRaw && headSnap.commit === 'uncommitted') return null;
  const expected = stripRefsHeads(expectedRaw);
  const current = currentRaw ? stripRefsHeads(currentRaw) : 'HEAD';
  return expected === current ? null : { expected, current };
}

function finalizeBranchEval(
  expected: string,
  current: string,
  commit: string | undefined,
  fp: SymbolFingerprint | null,
  anchor: CodeAnchor,
  canonicalRelFile: string
): BranchEvaluationResult {
  if (!commit) {
    return { mismatch: { expected_branch: expected, current_branch: current, expected_branch_status: 'ref_not_found', hint: `Anchor expects branch '${expected}' (current '${current}'), but ref '${expected}' was not found locally.` } };
  }
  const ext = path.extname(canonicalRelFile).toLowerCase();
  const matched = Boolean(fp && (anchor.signature_hash === undefined || fp.ast_hash === anchor.signature_hash || computeSignatureOnlyHash(fp.signature, ext) === anchor.signature_hash));
  if (matched && fp) {
    return {
      mismatch: { expected_branch: expected, current_branch: current, expected_branch_status: 'verified', verified_commit: commit, hint: `Anchor verified on branch '${expected}' (${commit}); current branch is '${current}'.` },
      provenance: { verified_on_commit: commit, verified_on_branch: expected, file: fp.file, line_start: fp.start_line, line_end: fp.end_line },
    };
  }
  return { mismatch: { expected_branch: expected, current_branch: current, expected_branch_status: 'drifted', hint: `Anchor drifted on both current branch '${current}' and expected branch '${expected}' (${commit}).` } };
}

function notCheckedResult(expected: string, current: string): BranchEvaluationResult {
  return { mismatch: { expected_branch: expected, current_branch: current, expected_branch_status: 'not_checked', hint: `Anchor expects branch '${expected}', current branch is '${current}' (verified on working tree).` } };
}

export function evaluateAnchorBranch(repoRoot: string, anchor: CodeAnchor, spec: string, canonicalRelFile: string, liveIsHealthy: boolean): BranchEvaluationResult | null {
  if (!anchor.branch?.trim()) return null;
  const pair = prepareBranchCheck(anchor.branch, readGitHeadSnapshot(repoRoot));
  if (!pair) return null;
  if (liveIsHealthy) return notCheckedResult(pair.expected, pair.current);
  const commit = resolveGitBranchCommit(repoRoot, pair.expected) ?? resolveGitBranchCommit(repoRoot, `origin/${pair.expected}`);
  const fp = commit ? extractSymbolFingerprintAtCommit(repoRoot, commit, spec, canonicalRelFile) : null;
  return finalizeBranchEval(pair.expected, pair.current, commit, fp, anchor, canonicalRelFile);
}

export async function evaluateAnchorBranchAsync(repoRoot: string, anchor: CodeAnchor, spec: string, canonicalRelFile: string, liveIsHealthy: boolean): Promise<BranchEvaluationResult | null> {
  if (!anchor.branch?.trim()) return null;
  const pair = prepareBranchCheck(anchor.branch, await readGitHeadSnapshotAsync(repoRoot));
  if (!pair) return null;
  if (liveIsHealthy) return notCheckedResult(pair.expected, pair.current);
  const commit = (await resolveGitBranchCommitAsync(repoRoot, pair.expected)) ?? (await resolveGitBranchCommitAsync(repoRoot, `origin/${pair.expected}`));
  const fp = commit ? await extractSymbolFingerprintAtCommitAsync(repoRoot, commit, spec, canonicalRelFile) : null;
  return finalizeBranchEval(pair.expected, pair.current, commit, fp, anchor, canonicalRelFile);
}

function isValidCommitSha(sha: string): boolean {
  return Boolean(sha && sha !== 'uncommitted' && /^[0-9a-f]{4,64}$/i.test(sha.trim()));
}

function normalizeBranchRef(branchName?: string): string | undefined {
  const clean = (branchName ?? '').trim();
  return !clean || clean === 'HEAD' || clean.includes('..') || clean.startsWith('-') ? undefined : clean;
}

export function isGitCommitPresent(workspaceRoot: string, commitSha: string): boolean {
  return isValidCommitSha(commitSha) && spawnGitSync(workspaceRoot, ['cat-file', '-e', `${commitSha.trim()}^{commit}`]).status === 0;
}

export async function isGitCommitPresentAsync(workspaceRoot: string, commitSha: string): Promise<boolean> {
  return isValidCommitSha(commitSha) && (await spawnGitAsync(workspaceRoot, ['cat-file', '-e', `${commitSha.trim()}^{commit}`])).status === 0;
}

export function isGitAncestorOfHead(workspaceRoot: string, commitSha: string): boolean {
  return isValidCommitSha(commitSha) && spawnGitSync(workspaceRoot, ['merge-base', '--is-ancestor', commitSha.trim(), 'HEAD']).status === 0;
}

export async function isGitAncestorOfHeadAsync(workspaceRoot: string, commitSha: string): Promise<boolean> {
  return isValidCommitSha(commitSha) && (await spawnGitAsync(workspaceRoot, ['merge-base', '--is-ancestor', commitSha.trim(), 'HEAD'])).status === 0;
}

export function resolveGitBranchCommit(workspaceRoot: string, branchName?: string): string | undefined {
  const clean = normalizeBranchRef(branchName);
  if (!clean) return undefined;
  const res = spawnGitSync(workspaceRoot, ['rev-parse', '--verify', '--short=12', `${clean}^{commit}`]);
  return res.status === 0 && res.stdout.trim() ? res.stdout.trim() : undefined;
}

export async function resolveGitBranchCommitAsync(workspaceRoot: string, branchName?: string): Promise<string | undefined> {
  const clean = normalizeBranchRef(branchName);
  if (!clean) return undefined;
  const res = await spawnGitAsync(workspaceRoot, ['rev-parse', '--verify', '--short=12', `${clean}^{commit}`]);
  return res.status === 0 && res.stdout.trim() ? res.stdout.trim() : undefined;
}

function firstBranchLine(stdout: string): string | undefined {
  return stdout.split(/\r?\n/).map((b) => b.trim()).find((b) => b && !b.startsWith('(') && b !== 'HEAD');
}

export function resolveCommitBranchLabel(workspaceRoot: string, commitSha: string, recordedBranch?: string): string {
  if (recordedBranch?.trim() && recordedBranch.trim() !== 'HEAD') return recordedBranch.trim();
  const res = spawnGitSync(workspaceRoot, ['branch', '--contains', commitSha.trim(), '--format=%(refname:short)']);
  return (res.status === 0 && firstBranchLine(res.stdout)) || 'other-branch';
}

export async function resolveCommitBranchLabelAsync(workspaceRoot: string, commitSha: string, recordedBranch?: string): Promise<string> {
  if (recordedBranch?.trim() && recordedBranch.trim() !== 'HEAD') return recordedBranch.trim();
  const res = await spawnGitAsync(workspaceRoot, ['branch', '--contains', commitSha.trim(), '--format=%(refname:short)']);
  return (res.status === 0 && firstBranchLine(res.stdout)) || 'other-branch';
}

function parseDescendantRefs(stdout: string, base: string, cur: string, limit: number): Array<{ commit: string; branch: string }> {
  const out: Array<{ commit: string; branch: string }> = [];
  const seen = new Set<string>();
  for (const raw of stdout.split(/\r?\n/)) {
    if (out.length >= limit) break;
    const sep = raw.trim().indexOf('|');
    if (sep === -1) continue;
    const sha = raw.trim().slice(0, sep).trim();
    const branch = raw.trim().slice(sep + 1).trim();
    if (!sha || !branch || branch === 'HEAD' || branch.endsWith('/HEAD') || seen.has(sha)) continue;
    if ((cur && (sha.startsWith(cur) || cur.startsWith(sha))) || (base && (sha.startsWith(base) || base.startsWith(sha)))) continue;
    seen.add(sha);
    out.push({ commit: sha, branch });
  }
  return out;
}

export function discoverDescendantBranchRefs(workspaceRoot: string, baseCommit: string, currentCommit: string, limit = 8): Array<{ commit: string; branch: string }> {
  if (!isGitCommitPresent(workspaceRoot, baseCommit)) return [];
  const res = spawnGitSync(workspaceRoot, ['for-each-ref', '--contains', baseCommit.trim(), '--sort=-committerdate', '--format=%(objectname:short=12)|%(refname:short)', 'refs/heads', 'refs/remotes'], 2000);
  return res.status === 0 ? parseDescendantRefs(res.stdout, baseCommit.trim(), currentCommit.trim(), limit) : [];
}

export async function discoverDescendantBranchRefsAsync(workspaceRoot: string, baseCommit: string, currentCommit: string, limit = 8): Promise<Array<{ commit: string; branch: string }>> {
  if (!(await isGitCommitPresentAsync(workspaceRoot, baseCommit))) return [];
  const res = await spawnGitAsync(workspaceRoot, ['for-each-ref', '--contains', baseCommit.trim(), '--sort=-committerdate', '--format=%(objectname:short=12)|%(refname:short)', 'refs/heads', 'refs/remotes'], 2000);
  return res.status === 0 ? parseDescendantRefs(res.stdout, baseCommit.trim(), currentCommit.trim(), limit) : [];
}

export function probeGitProvenance(
  repoRoot: string,
  anchor: CodeAnchor,
  spec: string,
  canonicalRelFile: string,
  options?: VerifyAnchorsOptions
): GitProvenanceMatch | undefined {
  if (!anchor.signature_hash || (!options?.checkGitProvenance && !options?.recordedBranch && !options?.baselineCommit)) {
    return undefined;
  }
  const refs: Array<{ commit: string; branchHint?: string }> = [];
  const pushRef = (commit?: string, branchHint?: string) => {
    const c = (commit ?? '').trim();
    if (c && !refs.some((r) => r.commit === c)) refs.push({ commit: c, ...(branchHint !== undefined ? { branchHint } : {}) });
  };
  const headSnap = readGitHeadSnapshot(repoRoot);
  if (options.baselineCommit && isGitCommitPresent(repoRoot, options.baselineCommit) && !isGitAncestorOfHead(repoRoot, options.baselineCommit)) {
    pushRef(options.baselineCommit, options.recordedBranch);
  }
  if (options.recordedBranch && options.recordedBranch !== headSnap.branch) {
    pushRef(resolveGitBranchCommit(repoRoot, options.recordedBranch) ?? resolveGitBranchCommit(repoRoot, `origin/${options.recordedBranch}`), options.recordedBranch);
  } else if (!options.recordedBranch && options.baselineCommit && isGitCommitPresent(repoRoot, options.baselineCommit)) {
    for (const d of discoverDescendantBranchRefs(repoRoot, options.baselineCommit, headSnap.commit, 8)) {
      pushRef(d.commit, d.branch);
    }
  }
  const ext = path.extname(canonicalRelFile).toLowerCase();
  for (const cand of refs) {
    const fp = extractSymbolFingerprintAtCommit(repoRoot, cand.commit, spec, canonicalRelFile);
    if (fp && (fp.ast_hash === anchor.signature_hash || computeSignatureOnlyHash(fp.signature, ext) === anchor.signature_hash)) {
      return {
        verified_on_commit: cand.commit,
        verified_on_branch: resolveCommitBranchLabel(repoRoot, cand.commit, cand.branchHint ?? options.recordedBranch),
        file: fp.file,
        line_start: fp.start_line,
        line_end: fp.end_line,
      };
    }
  }
  return undefined;
}

export async function probeGitProvenanceAsync(
  repoRoot: string,
  anchor: CodeAnchor,
  spec: string,
  canonicalRelFile: string,
  options?: VerifyAnchorsOptions
): Promise<GitProvenanceMatch | undefined> {
  if (!anchor.signature_hash || (!options?.checkGitProvenance && !options?.recordedBranch && !options?.baselineCommit)) {
    return undefined;
  }
  const refs: Array<{ commit: string; branchHint?: string }> = [];
  const pushRef = (commit?: string, branchHint?: string) => {
    const c = (commit ?? '').trim();
    if (c && !refs.some((r) => r.commit === c)) refs.push({ commit: c, ...(branchHint !== undefined ? { branchHint } : {}) });
  };
  const headSnap = await readGitHeadSnapshotAsync(repoRoot);
  if (options.baselineCommit && (await isGitCommitPresentAsync(repoRoot, options.baselineCommit)) && !(await isGitAncestorOfHeadAsync(repoRoot, options.baselineCommit))) {
    pushRef(options.baselineCommit, options.recordedBranch);
  }
  if (options.recordedBranch && options.recordedBranch !== headSnap.branch) {
    pushRef((await resolveGitBranchCommitAsync(repoRoot, options.recordedBranch)) ?? (await resolveGitBranchCommitAsync(repoRoot, `origin/${options.recordedBranch}`)), options.recordedBranch);
  } else if (!options.recordedBranch && options.baselineCommit && (await isGitCommitPresentAsync(repoRoot, options.baselineCommit))) {
    for (const d of await discoverDescendantBranchRefsAsync(repoRoot, options.baselineCommit, headSnap.commit, 8)) {
      pushRef(d.commit, d.branch);
    }
  }
  const ext = path.extname(canonicalRelFile).toLowerCase();
  for (const cand of refs) {
    const fp = await extractSymbolFingerprintAtCommitAsync(repoRoot, cand.commit, spec, canonicalRelFile);
    if (fp && (fp.ast_hash === anchor.signature_hash || computeSignatureOnlyHash(fp.signature, ext) === anchor.signature_hash)) {
      return {
        verified_on_commit: cand.commit,
        verified_on_branch: await resolveCommitBranchLabelAsync(repoRoot, cand.commit, cand.branchHint ?? options.recordedBranch),
        file: fp.file,
        line_start: fp.start_line,
        line_end: fp.end_line,
      };
    }
  }
  return undefined;
}
