export interface StrongPrefixSecretRule {
  readonly id: string;
  readonly category: 'secret';
  readonly label: string;
  readonly pattern: RegExp;
  readonly reason: string;
}

export interface PublicPiiRule {
  readonly id: string;
  readonly label: string;
  readonly pattern: RegExp;
  readonly reason: string;
}

export interface PublicPiiMatch {
  readonly id: string;
  readonly label: string;
  readonly reason: string;
  readonly value: string;
}

export interface PublicPiiViolation extends PublicPiiMatch {
  readonly location: 'frontmatter' | 'body';
}

// Build regexes dynamically so this module never self-matches literal secret prefixes.
export const STRONG_PREFIX_SECRET_RULES: readonly StrongPrefixSecretRule[] = [
  { id: 'secret-private-key-block', category: 'secret', label: 'Private key block', pattern: new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----`), reason: 'Hardcoded private key block detected' },
  { id: 'secret-openai-api-sk', category: 'secret', label: 'OpenAI/API sk token', pattern: new RegExp(`\\bsk${'-'}(?:proj-|ant-|svcacct-)?[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded API secret token detected' },
  { id: 'secret-github-token', category: 'secret', label: 'GitHub token', pattern: new RegExp(`\\bgh${'[pousr]'}_[A-Za-z0-9_]{20,}`), reason: 'Hardcoded GitHub token detected' },
  { id: 'secret-github-pat', category: 'secret', label: 'GitHub PAT', pattern: new RegExp(`\\bgithub${'_pat_'}[A-Za-z0-9_]{20,}`), reason: 'Hardcoded GitHub PAT detected' },
  { id: 'secret-aws-access-key', category: 'secret', label: 'AWS Access Key', pattern: new RegExp(`\\b(?:AK${'IA'}|AS${'IA'})[0-9A-Z]{16}\\b`), reason: 'Hardcoded AWS access key detected' },
  { id: 'secret-feishu-app-secret', category: 'secret', label: 'Feishu App Secret', pattern: new RegExp(`app_?sec${'ret'}['"]?\\s*[:=]\\s*['"]?[A-Za-z0-9]{16,}`, 'i'), reason: 'Hardcoded Feishu app secret detected' },
  { id: 'secret-feishu-cli-secret', category: 'secret', label: 'Feishu CLI secret', pattern: new RegExp(`cli${'_'}[a-z0-9]{12,}['"]?\\s*[,:]\\s*['"]?[A-Za-z0-9]{20,}`), reason: 'Hardcoded Feishu CLI secret detected' },
  { id: 'secret-google-api-key', category: 'secret', label: 'Google API key', pattern: new RegExp(`\\bAI${'za'}[0-9A-Za-z_-]{35}(?![0-9A-Za-z_-])`), reason: 'Hardcoded Google API key detected' },
  { id: 'secret-slack-token', category: 'secret', label: 'Slack token', pattern: new RegExp(`\\bxox${'[bparse]'}-[0-9A-Za-z-]{16,}\\b`), reason: 'Hardcoded Slack token detected' },
  { id: 'secret-slack-webhook', category: 'secret', label: 'Slack webhook URL', pattern: new RegExp(`https://hooks\\.slack\\.com/ser${'vices'}/T[A-Z0-9]{8,}/B[A-Z0-9]{8,}/[A-Za-z0-9]{20,}`), reason: 'Hardcoded Slack webhook URL detected' },
  { id: 'secret-feishu-webhook', category: 'secret', label: 'Feishu webhook URL', pattern: new RegExp(`https://open\\.(?:feishu\\.cn|larksuite\\.com)/open-apis/bot/v2/ho${'ok'}/[0-9a-f-]{20,}`, 'i'), reason: 'Hardcoded Feishu webhook URL detected' },
  { id: 'secret-gitlab-pat', category: 'secret', label: 'GitLab PAT', pattern: new RegExp(`\\bgl${'pat-'}[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded GitLab token detected' },
  { id: 'secret-huggingface-token', category: 'secret', label: 'HuggingFace token', pattern: new RegExp(`\\bh${'f_'}[A-Za-z0-9]{20,}\\b`), reason: 'Hardcoded HuggingFace token detected' },
  { id: 'secret-npm-token', category: 'secret', label: 'npm token', pattern: new RegExp(`\\bnp${'m_'}[A-Za-z0-9]{30,}\\b`), reason: 'Hardcoded npm access token detected' },
  { id: 'secret-pypi-token', category: 'secret', label: 'PyPI token', pattern: new RegExp(`\\bpyp${'i-AgE'}[A-Za-z0-9_-]{20,}`), reason: 'Hardcoded PyPI API token detected' },
  { id: 'secret-stripe-live-key', category: 'secret', label: 'Stripe live key', pattern: new RegExp(`\\b(?:sk|rk)_li${'ve_'}[0-9A-Za-z]{20,}\\b`), reason: 'Hardcoded Stripe live API key detected' },
  { id: 'secret-sendgrid-key', category: 'secret', label: 'SendGrid API key', pattern: new RegExp(`\\bS${'G\\.'}[A-Za-z0-9_-]{16,}\\.[A-Za-z0-9_-]{16,}\\b`), reason: 'Hardcoded SendGrid API key detected' },
  { id: 'secret-digitalocean-token', category: 'secret', label: 'DigitalOcean token', pattern: new RegExp(`\\bdop${'_v1_'}[0-9a-f]{64}\\b`, 'i'), reason: 'Hardcoded DigitalOcean token detected' },
];

// RFC 2606 / RFC 6761 / RFC 6762 reserved placeholder domains and GitHub noreply addresses.
export const PLACEHOLDER_EMAIL_DOMAIN_RE =
  /(?:^|\.)(?:example\.(?:com|org|net)|example|localhost|invalid|test|local|users\.noreply\.github\.com)$/i;

export const PUBLIC_PII_RULES: readonly PublicPiiRule[] = [
  { id: 'pii-email', label: 'Email address', pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?![A-Za-z0-9-])/, reason: 'Personal email address detected in public-visibility content' },
  { id: 'pii-cn-mobile', label: 'CN mobile number', pattern: /(?<![0-9A-Za-z_])(?:\+?86[-\s]?)?1[3-9]\d{9}(?![0-9A-Za-z_])/, reason: 'Mainland China mobile number detected in public-visibility content' },
  { id: 'pii-rfc1918-ipv4', label: 'RFC1918 private IPv4', pattern: /(?<![0-9.])(?:10\.(?:25[0-5]|2[0-4]\d|1?\d?\d)|172\.(?:1[6-9]|2\d|3[01])|192\.168)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)\.(?:25[0-5]|2[0-4]\d|1?\d?\d)(?![0-9]|\.[0-9])/, reason: 'Private RFC1918 IPv4 address detected in public-visibility content' },
  { id: 'pii-cn-id-18', label: 'CN 18-digit resident ID', pattern: /(?<![0-9A-Za-z_])[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9Xx](?![0-9A-Za-z_])/, reason: 'Mainland China 18-digit resident ID detected in public-visibility content' },
];

const CN_ID_WEIGHTS = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2] as const;
const CN_ID_CHECK_CHARS = '10X98765432';

export function isReservedPublicEmail(email: string): boolean {
  const trimmed = email.trim();
  const at = trimmed.lastIndexOf('@');
  if (at < 0) return false;
  return PLACEHOLDER_EMAIL_DOMAIN_RE.test(trimmed.slice(at + 1));
}

export function isValidCnResidentId(value: string): boolean {
  const id = value.trim().toUpperCase();
  if (!/^[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[0-9X]$/.test(id)) return false;
  const year = Number(id.slice(6, 10));
  const month = Number(id.slice(10, 12));
  const day = Number(id.slice(12, 14));
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return false;
  let sum = 0;
  for (let i = 0; i < 17; i++) sum += Number(id[i]) * CN_ID_WEIGHTS[i]!;
  return CN_ID_CHECK_CHARS[sum % 11] === id[17];
}

export function findPublicPiiMatch(text: string): PublicPiiMatch | null {
  if (!text) return null;
  for (const rule of PUBLIC_PII_RULES) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const re = new RegExp(rule.pattern.source, flags);
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      const value = match[0];
      if (rule.id === 'pii-email' && isReservedPublicEmail(value)) continue;
      if (rule.id === 'pii-cn-id-18' && !isValidCnResidentId(value)) continue;
      return { id: rule.id, label: rule.label, reason: rule.reason, value };
    }
  }
  return null;
}

export function scanPublicPiiViolations(input: {
  readonly frontmatterText: string;
  readonly body: string;
}): PublicPiiViolation | null {
  const fmHit = findPublicPiiMatch(input.frontmatterText);
  if (fmHit) return { ...fmHit, location: 'frontmatter' };
  const bodyHit = findPublicPiiMatch(input.body);
  if (bodyHit) return { ...bodyHit, location: 'body' };
  return null;
}
