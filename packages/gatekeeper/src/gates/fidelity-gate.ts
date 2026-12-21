import type { FactLedgerItem } from '@pcos/contracts';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin } from '../types.js';

const WIKI_LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const HUB_BASENAMES = new Set(['home', 'readme', 'index', 'atlas', 'moc']);
const INCOMPATIBLE_COMPARATORS: Readonly<Record<string, readonly string[]>> = {
  '<=': ['<', '>', '>=', '!='],
  '>=': ['>', '<', '<=', '!='],
  '<': ['<=', '>', '>=', '==', '!='],
  '>': ['>=', '<', '<=', '==', '!='],
  '==': ['!=', '<', '>'],
  '!=': ['=='],
};

function normalizeComparators(text: string): string {
  return text.replace(/≤/g, '<=').replace(/≥/g, '>=').replace(/≠/g, '!=').replace(/＞/g, '>').replace(/＜/g, '<').replace(/＝/g, '=');
}

function escapeRegExp(raw: string): string {
  return raw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildTokenBoundedValueRegex(val: string, unit?: string): RegExp {
  const valPat = escapeRegExp(val.trim());
  const unitPat = unit?.trim() ? `\\s*${escapeRegExp(unit.trim())}` : '';
  return new RegExp(`(?<![0-9a-zA-Z_])(?<!\\d\\.)${valPat}(?!\\.\\d)${unitPat}(?![0-9a-zA-Z_])`, 'i');
}

function buildCmpValueRegex(cmp: string, val: string, unit?: string): RegExp {
  const valPat = escapeRegExp(val.trim());
  const unitPat = unit?.trim() ? `\\s*${escapeRegExp(unit.trim())}` : '';
  const cmpPat = cmp.length === 1
    ? `(?<![<>=!])${escapeRegExp(cmp)}(?![=])`
    : `(?<![<>=!])${escapeRegExp(cmp)}`;
  return new RegExp(`${cmpPat}\\s*${valPat}(?!\\.\\d)${unitPat}(?![0-9a-zA-Z_])`, 'i');
}

function hasWrongComparator(text: string, item: FactLedgerItem, wrongCmps: readonly string[]): boolean {
  return wrongCmps.some((wrongCmp) => buildCmpValueRegex(wrongCmp, item.value, item.unit).test(text));
}

function hasComparatorInversion(
  currentHaystack: string,
  combinedHaystack: string,
  item: FactLedgerItem
): boolean {
  const cmp = item.comparator;
  const wrongCmps = cmp ? INCOMPATIBLE_COMPARATORS[cmp] : undefined;
  if (!cmp || !wrongCmps) return false;
  if (hasWrongComparator(currentHaystack, item, wrongCmps)) return true;
  if (buildCmpValueRegex(cmp, item.value, item.unit).test(combinedHaystack)) return false;
  return hasWrongComparator(combinedHaystack, item, wrongCmps);
}

function normalizeFallbackStem(raw: string): string | null {
  const clean = raw.split('#')[0]?.trim().toLowerCase().replace(/\\/g, '/') ?? '';
  if (!clean) return null;
  const colonIdx = clean.indexOf(':');
  const bare = (colonIdx === -1 ? clean : clean.slice(colonIdx + 1)).replace(/\.md$/i, '');
  const stem = bare.includes('/') ? bare.slice(bare.lastIndexOf('/') + 1) : bare;
  if (!stem || HUB_BASENAMES.has(stem)) return null;
  return stem;
}

function countNonHubPeerLinks(ctx: GateExecutionContext): number {
  const refs = new Set<string>();
  const selfKey = ctx.doc_key.toLowerCase();
  const selfId = ctx.frontmatter.id.toLowerCase();
  const addRef = (raw: string): void => {
    if (ctx.peer_resolver) {
      const resolved = ctx.peer_resolver(raw);
      if (!resolved || resolved.toLowerCase() === selfKey) return;
      refs.add(resolved.toLowerCase());
      return;
    }
    const stem = normalizeFallbackStem(raw);
    if (!stem || stem === selfId) return;
    refs.add(stem);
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

function checkFactLedger(ctx: GateExecutionContext): GateMiddlewareOutput | null {
  if (!ctx.fact_ledger) return null;
  const currentHaystack = normalizeComparators(ctx.body);
  const combinedHaystack = normalizeComparators(ctx.batch_combined_body ?? ctx.body);
  const missing: string[] = [];
  const inverted: string[] = [];

  for (const item of ctx.fact_ledger.items) {
    if (item.required === false) continue;
    const val = item.value.trim();
    if (!val) continue;
    if (!buildTokenBoundedValueRegex(val, item.unit).test(combinedHaystack)) {
      missing.push(`${item.token} (${val}${item.unit ?? ''})`);
      continue;
    }
    if (hasComparatorInversion(currentHaystack, combinedHaystack, item)) {
      inverted.push(`${item.token} (expected ${item.comparator} ${val}${item.unit ?? ''})`);
    }
  }

  if (inverted.length === 0 && missing.length === 0) return null;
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

/**
 * Mechanical Fidelity Gate (ADR-0002 D4):
 * - Blocks missing required thresholds or inverted comparators when `fact_ledger` is attached.
 * - Independently blocks orphan active Ring 2 domain syntheses with < 2 verified non-hub peer links when mount holds >= 3 domain cards.
 */
export function createFidelityGate(): GateMiddlewarePlugin {
  return {
    name: 'fidelity-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const ledgerBlock = checkFactLedger(ctx);
      if (ledgerBlock) return ledgerBlock;

      const isActiveDomainSynthesis =
        ctx.effective_ring === 'ring-2' &&
        ctx.frontmatter.type === 'domain' &&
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
