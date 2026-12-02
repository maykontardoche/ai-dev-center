import type { RiskLevel } from '@adc/contracts';

export type RiskCategory =
  | 'destructive'
  | 'vcs-remote'
  | 'vcs-history'
  | 'deploy'
  | 'publish'
  | 'database'
  | 'privilege'
  | 'remote-exec'
  | 'secrets'
  | 'infra';

export interface RiskSignal {
  category: RiskCategory;
  risk: RiskLevel;
  reason: string;
}

interface Rule extends RiskSignal {
  pattern: RegExp;
}

/** Regras aplicadas tanto a comandos quanto a descrições de missão/etapas. */
const RULES: Rule[] = [
  { pattern: /\brm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/i, category: 'destructive', risk: 'CRITICAL', reason: 'Remoção recursiva forçada (rm -rf)' },
  { pattern: /\bRemove-Item\b[^\n]*-Recurse/i, category: 'destructive', risk: 'HIGH', reason: 'Remoção recursiva (Remove-Item -Recurse)' },
  { pattern: /\b(rd|rmdir)\s+\/s\b/i, category: 'destructive', risk: 'HIGH', reason: 'Remoção recursiva de diretório' },
  { pattern: /\b(format|diskpart|mkfs|dd\s+if=)\b/i, category: 'destructive', risk: 'CRITICAL', reason: 'Operação de disco' },
  { pattern: /\bgit\s+push\b/i, category: 'vcs-remote', risk: 'HIGH', reason: 'Envio para repositório remoto (git push)' },
  { pattern: /\bgit\s+push\b[^\n]*(--force|-f\b|--force-with-lease)/i, category: 'vcs-history', risk: 'CRITICAL', reason: 'Push forçado reescreve histórico remoto' },
  { pattern: /\bgit\s+merge\b/i, category: 'vcs-remote', risk: 'MEDIUM', reason: 'Merge de branches' },
  { pattern: /\bgit\s+reset\s+--hard\b/i, category: 'vcs-history', risk: 'HIGH', reason: 'git reset --hard descarta alterações' },
  { pattern: /\bgit\s+clean\s+-[a-z]*f/i, category: 'destructive', risk: 'HIGH', reason: 'git clean remove arquivos não versionados' },
  { pattern: /\bgit\s+(rebase|filter-branch|filter-repo)\b/i, category: 'vcs-history', risk: 'HIGH', reason: 'Reescrita de histórico' },
  { pattern: /\b(gh|glab)\s+(pr|mr)\s+merge\b/i, category: 'vcs-remote', risk: 'HIGH', reason: 'Merge de pull request' },
  { pattern: /\b(deploy|vercel\s+--prod|fly\s+deploy|kubectl\s+(apply|delete|rollout)|helm\s+(install|upgrade|uninstall)|terraform\s+(apply|destroy)|az\s+\w+\s+(create|delete|deploy)|aws\s+\S+\s+(delete|terminate))/i, category: 'deploy', risk: 'CRITICAL', reason: 'Deploy ou alteração de infraestrutura' },
  { pattern: /\b(implantar|publicar em produ[cç][aã]o|subir para produ[cç][aã]o|fazer deploy)\b/i, category: 'deploy', risk: 'CRITICAL', reason: 'Deploy solicitado' },
  { pattern: /\b(npm|pnpm|yarn)\s+publish\b|\b(twine\s+upload|cargo\s+publish|dotnet\s+nuget\s+push)\b/i, category: 'publish', risk: 'CRITICAL', reason: 'Publicação de pacote' },
  { pattern: /\b(drop\s+(table|database|schema)|truncate\s+table|delete\s+from\s+\w+\s*(;|$))/i, category: 'database', risk: 'CRITICAL', reason: 'Comando destrutivo de banco de dados' },
  { pattern: /\b(prisma\s+migrate\s+(deploy|reset)|migrate\s+reset|db\s+push\s+--force-reset)\b/i, category: 'database', risk: 'HIGH', reason: 'Migração/reset de banco' },
  { pattern: /\b(sudo|runas|Start-Process\b[^\n]*-Verb\s+RunAs|Set-ExecutionPolicy)\b/i, category: 'privilege', risk: 'CRITICAL', reason: 'Elevação de privilégio' },
  { pattern: /\b(curl|wget|iwr|Invoke-WebRequest|irm|Invoke-RestMethod)\b[^\n|]*\|\s*(sh|bash|iex|Invoke-Expression|pwsh|powershell)\b/i, category: 'remote-exec', risk: 'CRITICAL', reason: 'Execução de script baixado da internet' },
  { pattern: /\b(Invoke-Expression|iex)\b/i, category: 'remote-exec', risk: 'HIGH', reason: 'Avaliação dinâmica de código (Invoke-Expression)' },
  { pattern: /(\.env\b|id_rsa|\.pem\b|credentials\.json|\.npmrc|\.git-credentials|\.ssh[\\/])/i, category: 'secrets', risk: 'HIGH', reason: 'Acesso a arquivo potencialmente sensível' },
  { pattern: /\b(reg\s+(add|delete)|Set-ItemProperty\s+HKLM|schtasks\s+\/create|sc\s+(create|delete|config))\b/i, category: 'infra', risk: 'HIGH', reason: 'Alteração de configuração do sistema' },
];

const ORDER: RiskLevel[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];

export function maxRisk(...levels: RiskLevel[]): RiskLevel {
  return levels.reduce<RiskLevel>((acc, l) => (ORDER.indexOf(l) > ORDER.indexOf(acc) ? l : acc), 'LOW');
}

export function riskAtLeast(level: RiskLevel, threshold: RiskLevel): boolean {
  return ORDER.indexOf(level) >= ORDER.indexOf(threshold);
}

export interface RiskAssessment {
  risk: RiskLevel;
  signals: RiskSignal[];
}

/** Classifica um comando ou texto livre quanto a risco operacional. */
export function assessRisk(text: string): RiskAssessment {
  const signals: RiskSignal[] = [];
  for (const rule of RULES) {
    if (rule.pattern.test(text)) {
      signals.push({ category: rule.category, risk: rule.risk, reason: rule.reason });
    }
  }
  return { risk: maxRisk(...signals.map((s) => s.risk)), signals };
}

/** Categorias que SEMPRE exigem aprovação humana, independente do modo de operação. */
export const ALWAYS_APPROVE_CATEGORIES: readonly RiskCategory[] = ['vcs-remote', 'vcs-history', 'deploy', 'publish', 'database', 'privilege', 'remote-exec'];

export function requiresHumanApproval(assessment: RiskAssessment): boolean {
  return assessment.risk === 'CRITICAL' || assessment.signals.some((s) => ALWAYS_APPROVE_CATEGORIES.includes(s.category));
}
