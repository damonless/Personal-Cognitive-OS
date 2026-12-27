import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Kept 1:1 with packages/gatekeeper/src/secret-pii-rules.ts (verified by tests/tooling/governance-scripts.test.mjs).
// Build regexes dynamically so this module never self-matches literal secret prefixes.
export const SECRET_PATTERNS = [
  { id: 'secret-private-key-block', label: 'Private key block', re: new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----`), reason: 'Hardcoded private key block detected' },
  { id: 'secret-openai-api-sk', label: 'OpenAI/API sk token', re: new RegExp(`\\bsk${'-'}(?:proj-|ant-|svcacct-)?[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded API secret token detected' },
  { id: 'secret-github-token', label: 'GitHub token', re: new RegExp(`\\bgh${'[pousr]'}_[A-Za-z0-9_]{20,}`), reason: 'Hardcoded GitHub token detected' },
  { id: 'secret-github-pat', label: 'GitHub PAT', re: new RegExp(`\\bgithub${'_pat_'}[A-Za-z0-9_]{20,}`), reason: 'Hardcoded GitHub PAT detected' },
  { id: 'secret-aws-access-key', label: 'AWS Access Key', re: new RegExp(`\\b(?:AK${'IA'}|AS${'IA'})[0-9A-Z]{16}\\b`), reason: 'Hardcoded AWS access key detected' },
  { id: 'secret-feishu-app-secret', label: 'Feishu App Secret', re: new RegExp(`app_?sec${'ret'}['"]?\\s*[:=]\\s*['"]?[A-Za-z0-9]{16,}`, 'i'), reason: 'Hardcoded Feishu app secret detected' },
  { id: 'secret-feishu-cli-secret', label: 'Feishu CLI secret', re: new RegExp(`cli${'_'}[a-z0-9]{12,}['"]?\\s*[,:]\\s*['"]?[A-Za-z0-9]{20,}`), reason: 'Hardcoded Feishu CLI secret detected' },
  { id: 'secret-google-api-key', label: 'Google API key', re: new RegExp(`\\bAI${'za'}[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])`), reason: 'Hardcoded Google API key detected' },
  { id: 'secret-slack-token', label: 'Slack token', re: new RegExp(`\\bxox${'[bparse]'}-[0-9A-Za-z-]{16,}\\b`), reason: 'Hardcoded Slack token detected' },
  { id: 'secret-slack-webhook', label: 'Slack webhook URL', re: new RegExp(`https://hooks\\.slack\\.com/ser${'vices'}/T[A-Z0-9]{8,}/B[A-Z0-9]{8,}/[A-Za-z0-9]{20,}`), reason: 'Hardcoded Slack webhook URL detected' },
  { id: 'secret-feishu-webhook', label: 'Feishu webhook URL', re: new RegExp(`https://open\\.(?:feishu\\.cn|larksuite\\.com)/open-apis/bot/v2/ho${'ok'}/[0-9a-f-]{20,}`, 'i'), reason: 'Hardcoded Feishu webhook URL detected' },
  { id: 'secret-gitlab-pat', label: 'GitLab PAT', re: new RegExp(`\\bgl${'pat-'}[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded GitLab token detected' },
  { id: 'secret-huggingface-token', label: 'HuggingFace token', re: new RegExp(`\\bh${'f_'}[A-Za-z0-9]{20,}\\b`), reason: 'Hardcoded HuggingFace token detected' },
  { id: 'secret-npm-token', label: 'npm token', re: new RegExp(`\\bnp${'m_'}[A-Za-z0-9]{30,}\\b`), reason: 'Hardcoded npm access token detected' },
  { id: 'secret-pypi-token', label: 'PyPI token', re: new RegExp(`\\bpyp${'i-AgE'}[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded PyPI API token detected' },
  { id: 'secret-stripe-live-key', label: 'Stripe live key', re: new RegExp(`\\b(?:sk|rk)_li${'ve_'}[0-9A-Za-z]{20,}\\b`), reason: 'Hardcoded Stripe live API key detected' },
  { id: 'secret-sendgrid-key', label: 'SendGrid API key', re: new RegExp(`\\bS${'G\\.'}[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}\\b`), reason: 'Hardcoded SendGrid API key detected' },
  { id: 'secret-digitalocean-token', label: 'DigitalOcean token', re: new RegExp(`\\bdop${'_v1_'}[0-9a-f]{64}\\b`, 'i'), reason: 'Hardcoded DigitalOcean token detected' },
];

// RFC 2606 / RFC 6761 / RFC 6762 reserved placeholder domains and GitHub noreply addresses.
export const PLACEHOLDER_EMAIL_DOMAIN_RE =
  /(?:^|\.)(?:example\.(?:com|org|net)|example|localhost|invalid|test|local|users\.noreply\.github\.com)$/i;

export const PUBLIC_PII_PATTERNS = [
  { id: 'pii-email', label: 'Email address', re: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?![A-Za-z0-9-])/, reason: 'Personal email address detected in public-visibility content' },
  { id: 'pii-cn-mobile', label: 'CN mobile number', re: /(?<![0-9A-Za-z_])(?:\+?86[-\s]?)?1[3-9]\d{9}(?![0-9A-Za-z_])/, reason: 'Mainland China mobile number detected in public-visibility content' },
  { id: 'pii-rfc1918-ipv4', label: 'RFC1918 private IPv4', re: /(?<![0-9.])(?:10\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![0-9]|\.[0-9])/, reason: 'Private RFC1918 IPv4 address detected in public-visibility content' },
  { id: 'pii-cn-id-18', label: 'CN 18-digit resident ID', re: /(?<![0-9A-Za-z_])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9Xx](?![0-9A-Za-z_])/, reason: 'Mainland China 18-digit resident ID detected in public-visibility content' },
];

const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2];
const CN_ID_CHECK_CHARS = '10X98765432';

export function isReservedPublicEmail(email) {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf('@');
  if (at < 0) return false;
  return PLACEHOLDER_EMAIL_DOMAIN_RE.test(trimmed.slice(at + 1));
}

export function isValidCnResidentId(value) {
  const id = value.trim().toUpperCase();
  if (!/^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9X]$/.test(id)) return false;
  const year = Number(id.slice(6, 10));
  const month = Number(id.slice(10, 12));
  const day = Number(id.slice(12, 14));
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * CN_ID_WEIGHTS[i];
  return CN_ID_CHECK_CHARS[sum % 11] === id[17];
}

export function findPublicPiiMatch(text) {
  if (!text) return null;
  for (const rule of PUBLIC_PII_PATTERNS) {
    const flags = rule.re.flags.includes('g') ? rule.re.flags : `${rule.re.flags}g`;
    const re = new RegExp(rule.re.source, flags);
    let match;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      if (rule.id === 'pii-email' && isReservedPublicEmail(value)) continue;
      if (rule.id === 'pii-cn-id-18' && !isValidCnResidentId(value)) continue;
      return { id: rule.id, label: rule.label, reason: rule.reason, value };
    }
  }
  return null;
}

// Generic OS user home / desktop / legacy dot-dir path detector (zero private or employer tokens).
export const HARDCODED_USER_PATH_RE = new RegExp(
  `(?:[A-Za-z]:[\\\\/]+(?:${'Us'}${'ers'}|${'Desk'}${'top'}|${'Docu'}${'ments'})[\\\\/]+|(?<![A-Za-z0-9_.-])/(?:${'Us'}${'ers'}|${'ho'}${'me'})/[A-Za-z0-9._-]+(?:/|['"\`\\s]|$)|~[\\\\/]\\.e${'vo'}[\\\\/])`,
  'i'
);

function parseGuardPayload(rawText, sourceLabel) {
  let parsed;
  try {
    parsed = JSON.parse(rawText);
  } catch (err) {
    throw new Error(`Invalid private guard config JSON (${sourceLabel}): ${err.message}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Private guard config must be a JSON object (${sourceLabel})`);
  }
  const pathPatterns = Array.isArray(parsed.path_patterns) ? parsed.path_patterns : [];
  const rules = Array.isArray(parsed.rules) ? parsed.rules : [];
  return { pathPatterns, rules };
}

function appendCompiledEntries(payload, sourceLabel, pathRegexes, privacyRules) {
  for (const pat of payload.pathPatterns) {
    if (typeof pat !== 'string' || !pat.trim()) {
      throw new Error(`Invalid path_patterns entry in ${sourceLabel}`);
    }
    pathRegexes.push(new RegExp(pat, 'i'));
  }
  for (const item of payload.rules) {
    if (!item || typeof item.label !== 'string' || typeof item.pattern !== 'string' || !item.pattern.trim()) {
      throw new Error(`Invalid rule entry in ${sourceLabel}`);
    }
    const flags = typeof item.flags === 'string' ? item.flags.replace(/g/g, '') : 'i';
    privacyRules.push({ label: item.label, re: new RegExp(item.pattern, flags) });
  }
}

/**
 * Load externalized private guard rules from `~/.pcos/private-guard-words.json`,
 * `PCOS_PRIVATE_GUARD_WORDS_FILE`, `PCOS_PRIVATE_GUARD_WORDS_JSON`, or test overrides.
 */
export function resolvePrivateGuardConfig(options = {}) {
  const env = options.env ?? process.env;
  const homeDir = options.homeDir ?? os.homedir();
  const includeDefaultFile = options.includeDefaultFile ?? true;
  const explicitFile = options.configFile ?? env['PCOS_PRIVATE_GUARD_WORDS_FILE'];
  const inlineJson = options.configJson ?? env['PCOS_PRIVATE_GUARD_WORDS_JSON'];

  const pathRegexes = [HARDCODED_USER_PATH_RE];
  const privacyRules = [];

  if (explicitFile && String(explicitFile).trim()) {
    const abs = path.resolve(String(explicitFile).trim());
    const raw = fs.readFileSync(abs, 'utf8');
    appendCompiledEntries(parseGuardPayload(raw, abs), abs, pathRegexes, privacyRules);
  } else if (includeDefaultFile && homeDir) {
    const defaultFile = path.join(homeDir, '.pcos', 'private-guard-words.json');
    if (fs.existsSync(defaultFile)) {
      const raw = fs.readFileSync(defaultFile, 'utf8');
      appendCompiledEntries(parseGuardPayload(raw, defaultFile), defaultFile, pathRegexes, privacyRules);
    }
  }

  if (inlineJson && String(inlineJson).trim()) {
    appendCompiledEntries(
      parseGuardPayload(String(inlineJson), 'PCOS_PRIVATE_GUARD_WORDS_JSON'),
      'PCOS_PRIVATE_GUARD_WORDS_JSON',
      pathRegexes,
      privacyRules
    );
  }

  if (options.extraPathPatterns || options.extraRules) {
    appendCompiledEntries(
      { pathPatterns: options.extraPathPatterns ?? [], rules: options.extraRules ?? [] },
      'options.privateGuard',
      pathRegexes,
      privacyRules
    );
  }

  return { pathRegexes, privacyRules };
}

export const PRIVACY_REGRESSION_PATTERNS = resolvePrivateGuardConfig().privacyRules;
