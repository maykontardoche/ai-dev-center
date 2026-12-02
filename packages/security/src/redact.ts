/**
 * Redação de segredos. Aplicada no Desktop Agent ANTES de qualquer evento sair
 * da máquina e novamente na API antes de persistir (defesa em profundidade).
 */

const REDACTED = '[REDACTED]';

interface Rule {
  name: string;
  pattern: RegExp;
  /** Grupo a preservar antes do segredo (ex.: nome da variável). */
  keepPrefixGroup?: number;
}

const RULES: Rule[] = [
  { name: 'pem-private-key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g },
  { name: 'anthropic-key', pattern: /\bsk-ant-[A-Za-z0-9_-]{16,}/g },
  { name: 'openai-key', pattern: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g },
  { name: 'github-token', pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { name: 'github-pat', pattern: /\bgithub_pat_[A-Za-z0-9_]{40,}\b/g },
  { name: 'gitlab-token', pattern: /\bglpat-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'aws-access-key', pattern: /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g },
  { name: 'google-api-key', pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: 'slack-token', pattern: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'stripe-key', pattern: /\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}\b/g },
  { name: 'npm-token', pattern: /\bnpm_[A-Za-z0-9]{36}\b/g },
  { name: 'azure-conn', pattern: /(AccountKey|SharedAccessKey|SharedAccessSignature)=([^;\s"']+)/gi, keepPrefixGroup: 1 },
  { name: 'jwt', pattern: /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g },
  { name: 'bearer', pattern: /(\b(?:Bearer|Basic)\s+)[A-Za-z0-9._~+/=-]{12,}/gi, keepPrefixGroup: 1 },
  { name: 'url-credentials', pattern: /(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@"']+:)[^\s@/"']+(?=@)/gi, keepPrefixGroup: 1 },
  {
    name: 'key-value-secret',
    pattern:
      /(\b[A-Za-z0-9_.-]*(?:password|passwd|pwd|secret|token|api[_-]?key|access[_-]?key|private[_-]?key|client[_-]?secret|auth)[A-Za-z0-9_.-]*["']?\s*[:=]\s*["']?)([^\s"',;}{]{6,})/gi,
    keepPrefixGroup: 1,
  },
];

export interface RedactionResult {
  text: string;
  redactions: number;
  rules: string[];
}

export function redactSecretsDetailed(input: string): RedactionResult {
  if (!input) return { text: input, redactions: 0, rules: [] };
  let text = input;
  let redactions = 0;
  const rules = new Set<string>();
  for (const rule of RULES) {
    text = text.replace(rule.pattern, (...args: unknown[]) => {
      const match = String(args[0]);
      if (match.includes(REDACTED)) return match;
      redactions++;
      rules.add(rule.name);
      if (rule.keepPrefixGroup) {
        const prefix = String(args[rule.keepPrefixGroup] ?? '');
        return `${prefix}${REDACTED}`;
      }
      return REDACTED;
    });
  }
  return { text, redactions, rules: [...rules] };
}

export function redactSecrets(input: string): string {
  return redactSecretsDetailed(input).text;
}

const SENSITIVE_KEY = /(password|passwd|secret|token|api[_-]?key|authorization|cookie|credential|private[_-]?key)/i;

/** Redige recursivamente objetos (chaves sensíveis são substituídas integralmente). */
export function redactObject<T>(value: T, depth = 0): T {
  if (depth > 8) return '[TRUNCATED]' as unknown as T;
  if (typeof value === 'string') return redactSecrets(value) as unknown as T;
  if (Array.isArray(value)) return value.map((v) => redactObject(v, depth + 1)) as unknown as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      out[key] = SENSITIVE_KEY.test(key) && v != null && v !== '' ? REDACTED : redactObject(v, depth + 1);
    }
    return out as T;
  }
  return value;
}

/** Trunca preservando início e fim — útil para saídas longas de agentes. */
export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.7);
  const tail = max - head - 40;
  return `${text.slice(0, head)}\n… [${text.length - head - tail} caracteres omitidos] …\n${text.slice(-tail)}`;
}

/** Remove credenciais embutidas em URLs de repositório (https://user:token@host/...). */
export function sanitizeRemoteUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
      const u = new URL(trimmed);
      u.username = '';
      u.password = '';
      u.search = '';
      return u.toString();
    }
  } catch {
    /* formato scp-like (git@host:org/repo.git) segue abaixo */
  }
  return redactSecrets(trimmed);
}
