import {
  MCP_TOOL_NAMES,
  loadFrozenSchema,
  type JsonSchema,
  type McpToolName,
} from '@pcos/contracts';

export interface McpToolDescriptor {
  readonly name: McpToolName;
  readonly description: string;
  readonly inputSchema: Record<string, unknown>;
}

const TOOL_DESCRIPTIONS: Readonly<Record<McpToolName, string>> = {
  pcos_search:
    'Search the cognitive palace via L0 overview or L1 incremental dual-FTS5 + <3 CJK + bilingual lexicon with token budget caps and asset URI resolution.',
  pcos_inspect:
    'Load L2 document slices by section or line_range, returning current sha256, resolved_assets, and on-demand AST code_anchors freshness.',
  pcos_run:
    'Execute a registered Ring 1/90-Capabilities micro-tool inside @pcos/runtime-exec sandbox with sha256-cached --self-test and bounded timeout.',
  pcos_propose:
    'Propose create, update, or supersede mutations through @pcos/curator with Gatekeeper checks, 4-line catalog cards, expected_sha256 locking, and preference sync.',
  pcos_curate:
    'Run anti-entropy curation actions (move, retire, inbox_triage, decay_audit, dedup_scan, anchor_audit, health_score, resolve_pref_conflict, undo_pref, restore, reflect_brief).',
};

const TOOL_INPUT_DEF_KEYS: Readonly<Record<McpToolName, string>> = {
  pcos_search: 'SearchInput',
  pcos_inspect: 'InspectInput',
  pcos_run: 'RunInput',
  pcos_propose: 'ProposeInput',
  pcos_curate: 'CurateInput',
};

const TOOL_OUTPUT_DEF_KEYS: Readonly<Record<McpToolName, string>> = {
  pcos_search: 'SearchOutput',
  pcos_inspect: 'InspectOutput',
  pcos_run: 'RunOutput',
  pcos_propose: 'ProposeOutput',
  pcos_curate: 'CurateOutput',
};

function inlineLocalRefs(
  node: unknown,
  defs: Readonly<Record<string, JsonSchema>>
): unknown {
  if (Array.isArray(node)) {
    return node.map((item) => inlineLocalRefs(item, defs));
  }
  if (!node || typeof node !== 'object') {
    return node;
  }
  const obj = node as Record<string, unknown>;
  const ref = obj['$ref'];
  if (typeof ref === 'string' && ref.startsWith('#/$defs/')) {
    const defName = ref.slice('#/$defs/'.length);
    const resolved = defs[defName];
    if (resolved) {
      return inlineLocalRefs(structuredClone(resolved), defs);
    }
  }
  const copy: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(obj)) {
    copy[key] = inlineLocalRefs(val, defs);
  }
  return copy;
}

function buildDescriptors(): readonly McpToolDescriptor[] {
  const root = loadFrozenSchema('mcpTools');
  const defs = (root.$defs ?? {}) as Readonly<Record<string, JsonSchema>>;
  return Object.freeze(
    MCP_TOOL_NAMES.map((name) => {
      const defKey = TOOL_INPUT_DEF_KEYS[name];
      const rawSchema = defs[defKey];
      const inlined = inlineLocalRefs(rawSchema ?? { type: 'object' }, defs) as Record<string, unknown>;
      return Object.freeze({
        name,
        description: TOOL_DESCRIPTIONS[name],
        inputSchema: inlined,
      });
    })
  );
}

/**
 * Strictly 5 orthogonal Meta-MCP tools aligned 1:1 with `schemas/mcp-tools.schema.json`.
 */
export const PCOS_MCP_TOOLS: readonly McpToolDescriptor[] = buildDescriptors();

/**
 * Build an envelope conforming to the root `schemas/mcp-tools.schema.json` contract.
 */
export function buildContractEnvelope(): Record<string, unknown> {
  const root = loadFrozenSchema('mcpTools');
  const defs = (root.$defs ?? {}) as Readonly<Record<string, JsonSchema>>;
  const tools: Record<string, unknown> = {};
  for (const name of MCP_TOOL_NAMES) {
    const inDef = defs[TOOL_INPUT_DEF_KEYS[name]] ?? {};
    const outDef = defs[TOOL_OUTPUT_DEF_KEYS[name]] ?? {};
    tools[name] = {
      input: inlineLocalRefs(inDef, defs),
      output: inlineLocalRefs(outDef, defs),
    };
  }
  return {
    tool_count: MCP_TOOL_NAMES.length,
    tools,
  };
}
