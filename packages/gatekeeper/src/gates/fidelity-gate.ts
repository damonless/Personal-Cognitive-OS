import type { FactLedgerItem } from '@pcos/contracts';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin } from '../types.js';

const WIKI_LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const HUB_BASENAMES = new Set(['home', 'readme', 'index', 'atlas', 'moc']);

function normalizeComparators(text: string): string {
  return text.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/≠/g, '!=').replace(/＞/g, '>').replace(/＜/g, '<').replace(/＝/g, '=');
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hasComparatorInversion(haystack: string, item: FactLedgerItem): boolean {
  const cmp = item.comparator;
  if (!cmp || (cmp !== '<=' && cmp !== '>=' && cmp !== '<' && cmp !== '>')) return false;
  const valPat = escapeRegExp(item.value.trim());
  const unitPat = item.unit ? `\\s*${escapeRegExp(item.unit.trim())}` : '';
  const exactRe = new RegExp(`(?<![<>=!])${escapeRegExp(cmp)}\\s*${valPat}${unitPat}`, 'i');
  if (exactRe.test(haystack)) return false;

  const inverseMap: Readonly<Record<string, string>> = {
    '<=': '<',
    '>=': '>',
    '<': '<=',
    '>': '>=',
  };
  const wrongCmp = inverseMap[cmp];
  if (!wrongCmp) return false;
  const wrongRe =
    wrongCmp.length === 1
      ? new RegExp(`${escapeRegExp(wrongCmp)}(?![=])\\s*${valPat}${unitPat}`, 'i')
      : new RegExp(`(?<![<>=!])${escapeRegExp(wrongCmp)}\\s*${valPat}${unitPat}`, 'i');
  return wrongRe.test(haystack);
}

function countNonHubPeerLinks(ctx: GateExecutionContext): number {
  const refs = new Set<string>();
  const addRef = (raw: string): void => {
    const clean = raw.split('#')[0]?.trim().toLowerCase().replace(/\\/g, '/') ?? '';
    if (!clean) return;
    const colonIdx = clean.indexOf(':');
    const bare = (colonIdx === -1 ? clean : clean.slice(colonIdx + 1)).replace(/\.md$/i, '');
    const stem = bare.includes('/') ? bare.slice(bare.lastIndexOf('/') + 1) : bare;
    if (!stem || HUB_BASENAMES.has(stem)) return;
    refs.add(bare);
  };
  for (const link of ctx.frontmatter.links ?? []) addRef(link);
  let inFence = false;
  for (const line of ctx.body.replace(/\r\n/g, '\n').split('\n')) {
    if (/^(`{3,}|~{3,})/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    WIKI_LINK_RE.lastIndex = 0;
    for (const m of line.matchAll(WIKI_LINK_RE)) {
      if (m[1]) addRef(m[1]);
    }
  }
  return refs.size;
}

/**
 * Mechanical Fidelity Gate (ADR-0002 D4):
 * - Blocks missing required thresholds or inverted comparators (`<=` vs `<`, `>=` vs `>`) when `fact_ledger` is attached.
 * - Blocks orphan active Ring 2 domain syntheses with fewer than 2 non-hub peer links when the mount holds >= 3 domain cards.
 */
export function createFidelityGate(): GateMiddlewarePlugin {
  return {
    name: 'fidelity-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      if (!ctx.fact_ledger) {
        return { gate_name: 'fidelity-gate', decision: 'pass' };
      }
      const haystack = normalizeComparators(ctx.batch_combined_body ?? ctx.body);
      const lowerHaystack = haystack.toLowerCase();
      const missing: string[] = [];
      const inverted: string[] = [];

      for (const item of ctx.fact_ledger.items) {
        if (item.required === false) continue;
        const val = item.value.trim();
        if (!val) continue;
        if (!lowerHaystack.includes(val.toLowerCase())) {
          missing.push(`${item.token} (${val}${item.unit ?? ''})`);
          continue;
        }
        if (hasComparatorInversion(haystack, item)) {
          inverted.push(`${item.token} (expected ${item.comparator} ${val}${item.unit ?? ''})`);
        }
      }

      if (inverted.length > 0 || missing.length > 0) {
        const parts: string[] = [];
        if (inverted.length > 0) parts.push(`comparator mismatch: ${inverted.slice(0, 5).join('; ')}`);
        if (missing.length > 0) parts.push(`missing required facts: ${missing.slice(0, 5).join('; ')}`);
        return {
          gate_name: 'fidelity-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_SCHEMA_INVALID',
          message: `fidelity-gate blocked write (${parts.join(' | ')})`,
          detail: { inverted, missing },
        };
      }

      const isActiveDomainSynthesis =
        ctx.effective_ring === 'ring-2' &&
        ctx.frontmatter.status === 'active' &&
        (ctx.action === 'create' || ctx.action === 'supersede') &&
        (ctx.existing_domain_card_count ?? 0) >= 3;

      if (isActiveDomainSynthesis) {
        const peerCount = countNonHubPeerLinks(ctx);
        if (peerCount < 2) {
          return {
            gate_name: 'fidelity-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_SCHEMA_INVALID',
            message: `fidelity-gate: active Ring 2 domain synthesis requires >= 2 non-hub peer links (found ${peerCount})`,
            detail: { peer_links: peerCount },
          };
        }
      }

      return { gate_name: 'fidelity-gate', decision: 'pass' };
    },
  };
}
