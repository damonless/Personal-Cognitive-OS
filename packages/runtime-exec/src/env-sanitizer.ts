export const ALLOWED_OS_ENV_KEYS: ReadonlySet<string> = new Set([
  'PATH',
  'PATHEXT',
  'COMSPEC',
  'SYSTEMROOT',
  'SYSTEMDRIVE',
  'WINDIR',
  'TMP',
  'TEMP',
  'TMPDIR',
  'HOME',
  'USERPROFILE',
  'LANG',
  'LC_ALL',
]);

const SENSITIVE_ENV_KEY_RE =
  /((?:KEY|TOKEN|SECRET|PASSWORD|PASSWD|PWD|AUTH|CREDENTIAL|PRIVATE|COOKIE|SESSION|JWT|BEARER|CERT|SIGNATURE|WEBHOOK|DSN|DATABASE_URL)|^(?:AWS_|GITHUB_|GH_|ANTHROPIC_|OPENAI_|GEMINI_|GOOGLE_|FEISHU_|LARK_|AZURE_|SLACK_|STRIPE_|NPM_))/i;

/**
 * Strip sensitive and non-whitelisted host environment variables before launching a sandboxed tool.
 */
export function sanitizeSandboxEnv(rawEnv: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, val] of Object.entries(rawEnv)) {
    if (val === undefined) continue;
    const upper = key.toUpperCase();
    if (SENSITIVE_ENV_KEY_RE.test(upper)) continue;
    if (ALLOWED_OS_ENV_KEYS.has(upper)) {
      sanitized[key] = val;
    }
  }
  return sanitized;
}

export interface ChildSandboxEnvMeta {
  readonly toolId: string;
  readonly serializedArgs: string;
  readonly selfTest: boolean;
  readonly cwd: string;
  readonly tmpDir?: string;
}

/**
 * Construct the deterministic child process environment on top of a sanitized OS allowlist.
 */
export function buildChildSandboxEnv(
  baseSanitizedEnv: Record<string, string>,
  meta: ChildSandboxEnvMeta
): Record<string, string> {
  const env: Record<string, string> = {
    ...baseSanitizedEnv,
    PYTHONIOENCODING: 'utf-8',
    PYTHONUTF8: '1',
    PYTHONNOUSERSITE: '1',
    PCOS_SANDBOX: '1',
    PCOS_SELF_TEST: meta.selfTest ? '1' : '0',
    PCOS_TOOL_ID: meta.toolId,
    PCOS_ARGS_JSON: meta.serializedArgs,
    PCOS_WORKSPACE: meta.cwd,
  };

  if (typeof meta.tmpDir === 'string' && meta.tmpDir.trim().length > 0) {
    for (const existingKey of Object.keys(env)) {
      const upper = existingKey.toUpperCase();
      if (upper === 'TMP' || upper === 'TEMP' || upper === 'TMPDIR') {
        delete env[existingKey];
      }
    }
    env['TMP'] = meta.tmpDir;
    env['TEMP'] = meta.tmpDir;
    env['TMPDIR'] = meta.tmpDir;
  }

  return env;
}
