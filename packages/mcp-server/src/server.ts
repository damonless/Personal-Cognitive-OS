import {
  MCP_TOOL_NAMES,
  type McpToolContractMap,
  type McpToolName,
} from '@pcos/contracts';
import {
  computeConfigStatSignature,
  createMcpRuntimeContext,
  type McpRuntimeContext,
  type McpServerOptions,
} from './context.js';
import { handlePcosInspect } from './handle-inspect.js';
import { handlePcosCurate, handlePcosPropose, handlePcosRun } from './handle-mutations.js';
import { handlePcosSearch } from './handle-search.js';
import { PCOS_MCP_TOOLS, type McpToolDescriptor } from './tool-manifest.js';

export type JsonRpcId = string | number | null;

export interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: JsonRpcId;
  readonly result?: unknown;
  readonly error?: {
    readonly code: number;
    readonly message: string;
    readonly data?: unknown;
  };
}

const TOOL_NAME_SET: ReadonlySet<string> = new Set(MCP_TOOL_NAMES);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function makeRpcError(id: JsonRpcId, code: number, message: string, data?: unknown): JsonRpcResponse {
  return {
    jsonrpc: '2.0',
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function writeFramedMessage(
  output: NodeJS.WritableStream,
  response: JsonRpcResponse,
  mode: 'ndjson' | 'content-length'
): void {
  const json = JSON.stringify(response);
  if (mode === 'content-length') {
    const byteLen = Buffer.byteLength(json, 'utf8');
    output.write(`Content-Length: ${byteLen}\r\n\r\n${json}`);
    return;
  }
  output.write(`${json}\n`);
}

function tryConsumeFrame(buffer: string): {
  frame: string;
  rest: string;
  mode: 'ndjson' | 'content-length';
} | null {
  const trimmedStart = buffer.replace(/^(?:\r?\n)+/, '');
  if (!trimmedStart) return null;
  if (/^content-length:/i.test(trimmedStart)) {
    const headerEnd = trimmedStart.indexOf('\r\n\r\n');
    const altEnd = headerEnd === -1 ? trimmedStart.indexOf('\n\n') : headerEnd;
    const sepLen = headerEnd !== -1 ? 4 : 2;
    if (altEnd === -1) return null;
    const headerBlock = trimmedStart.slice(0, altEnd);
    const match = /content-length:\s*(\d+)/i.exec(headerBlock);
    if (!match?.[1]) return null;
    const len = Number.parseInt(match[1], 10);
    const bodyStart = altEnd + sepLen;
    const bodySlice = Buffer.from(trimmedStart.slice(bodyStart), 'utf8');
    if (bodySlice.length < len) return null;
    const frame = bodySlice.subarray(0, len).toString('utf8');
    const rest = bodySlice.subarray(len).toString('utf8');
    return { frame, rest, mode: 'content-length' };
  }
  const nlIdx = trimmedStart.indexOf('\n');
  if (nlIdx === -1) return null;
  const frame = trimmedStart.slice(0, nlIdx).replace(/\r$/, '');
  const rest = trimmedStart.slice(nlIdx + 1);
  return { frame, rest, mode: 'ndjson' };
}

/**
 * Thin Layer 4A Meta-MCP server exposing strictly 5 orthogonal tools over stdio JSON-RPC.
 */
export class PcosMcpServer {
  private currentContext: McpRuntimeContext;
  private readonly initOptions: McpServerOptions;
  private configStatSignature: string;
  private reloadPromise: Promise<void> | null = null;

  private constructor(
    context: McpRuntimeContext,
    initOptions: McpServerOptions,
    configStatSignature: string
  ) {
    this.currentContext = context;
    this.initOptions = initOptions;
    this.configStatSignature = configStatSignature;
  }

  static open(options: McpServerOptions): PcosMcpServer {
    const context = createMcpRuntimeContext(options);
    const sig = computeConfigStatSignature(context.curator.context.palaceRoot);
    return new PcosMcpServer(context, options, sig);
  }

  get context(): McpRuntimeContext {
    return this.currentContext;
  }

  private shouldAutoReload(): boolean {
    return (
      this.initOptions.autoReload !== false &&
      this.initOptions.sandbox === undefined &&
      this.initOptions.federatedProvider === undefined
    );
  }

  private async reloadIfConfigChanged(): Promise<void> {
    if (!this.shouldAutoReload()) return;
    if (this.reloadPromise) {
      await this.reloadPromise;
    }
    const palaceRoot = this.currentContext.curator.context.palaceRoot;
    const nextSig = computeConfigStatSignature(palaceRoot);
    if (nextSig === this.configStatSignature) return;

    const task = (async () => {
      try {
        const nextCtx = await createMcpRuntimeContext(this.initOptions);
        const oldCtx = this.currentContext;
        this.currentContext = nextCtx;
        this.configStatSignature = nextSig;
        await oldCtx.close();
      } catch {
        // Build-before-swap: keep currentContext healthy and retryable on next call.
      } finally {
        this.reloadPromise = null;
      }
    })();
    this.reloadPromise = task;
    await task;
  }

  listTools(): readonly McpToolDescriptor[] {
    return PCOS_MCP_TOOLS;
  }

  async callTool<K extends McpToolName>(
    name: K,
    args: unknown
  ): Promise<McpToolContractMap[K]['output']> {
    await this.reloadIfConfigChanged();
    switch (name) {
      case 'pcos_search':
        return handlePcosSearch(this.context, args) as Promise<McpToolContractMap[K]['output']>;
      case 'pcos_inspect':
        return handlePcosInspect(this.context, args) as Promise<McpToolContractMap[K]['output']>;
      case 'pcos_run':
        return handlePcosRun(this.context, args) as Promise<McpToolContractMap[K]['output']>;
      case 'pcos_propose':
        return handlePcosPropose(this.context, args) as Promise<McpToolContractMap[K]['output']>;
      case 'pcos_curate':
        return handlePcosCurate(this.context, args) as Promise<McpToolContractMap[K]['output']>;
    }
  }

  async handleJsonRpc(request: unknown): Promise<JsonRpcResponse | null> {
    if (!isRecord(request) || request['jsonrpc'] !== '2.0' || typeof request['method'] !== 'string') {
      const id = isRecord(request) && (typeof request['id'] === 'string' || typeof request['id'] === 'number')
        ? request['id']
        : null;
      return makeRpcError(id, -32600, 'Invalid JSON-RPC 2.0 request');
    }

    const hasId = Object.prototype.hasOwnProperty.call(request, 'id') && request['id'] !== undefined;
    const id = hasId ? (request['id'] as JsonRpcId) : null;
    const method = request['method'];
    const params = isRecord(request['params']) ? request['params'] : {};

    if (!hasId) {
      return null;
    }

    if (method === 'initialize') {
      const clientProto = typeof params['protocolVersion'] === 'string' ? params['protocolVersion'] : '2024-11-05';
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: clientProto,
          capabilities: { tools: { listChanged: false } },
          serverInfo: { name: this.context.serverName, version: this.context.serverVersion },
        },
      };
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: PCOS_MCP_TOOLS } };
    }
    if (method === 'tools/call') {
      const toolName = params['name'];
      if (typeof toolName !== 'string' || !TOOL_NAME_SET.has(toolName)) {
        return makeRpcError(
          id,
          -32602,
          `Unknown MCP tool "${String(toolName)}". PCOS exposes strictly 5 tools.`
        );
      }
      const toolArgs = params['arguments'] ?? {};
      const out = await this.callTool(toolName as McpToolName, toolArgs);
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(out) }],
          structuredContent: out,
          isError: Boolean(out.error),
        },
      };
    }

    return makeRpcError(id, -32601, `Method not found: ${method}`);
  }

  private async dispatchFramedLine(
    output: NodeJS.WritableStream,
    frame: string,
    mode: 'ndjson' | 'content-length',
    isClosed: () => boolean
  ): Promise<void> {
    if (isClosed()) return;
    try {
      const req = JSON.parse(frame) as unknown;
      const res = await this.handleJsonRpc(req);
      if (res && !isClosed()) writeFramedMessage(output, res, mode);
    } catch {
      if (!isClosed()) writeFramedMessage(output, makeRpcError(null, -32700, 'Parse error'), mode);
    }
  }

  attachStdio(
    input: NodeJS.ReadableStream,
    output: NodeJS.WritableStream,
    options?: { readonly onEnd?: () => void }
  ): { close: () => void } {
    let buffer = '';
    let chain = Promise.resolve();
    let closed = false;
    let ended = false;
    let endNotified = false;
    const isClosed = () => closed;

    const onData = (data: Buffer | string) => {
      buffer += typeof data === 'string' ? data : data.toString('utf8');
      for (let parsed = tryConsumeFrame(buffer); parsed; parsed = tryConsumeFrame(buffer)) {
        buffer = parsed.rest;
        if (!parsed.frame.trim()) continue;
        chain = chain.then(() => {
          if (closed) return;
          return this.dispatchFramedLine(output, parsed.frame, parsed.mode, isClosed);
        });
      }
    };
    const onInputEnd = () => {
      if (closed || ended) return;
      ended = true;
      void chain.finally(() => {
        if (closed || endNotified) return;
        endNotified = true;
        options?.onEnd?.();
      });
    };
    const onInputError = () => {};

    input.on('data', onData);
    input.on('end', onInputEnd);
    input.on('close', onInputEnd);
    input.on('error', onInputError);
    return {
      close: () => {
        closed = true;
        input.off('data', onData);
        input.off('end', onInputEnd);
        input.off('close', onInputEnd);
        input.off('error', onInputError);
      },
    };
  }

  close(): void {
    this.context.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}
