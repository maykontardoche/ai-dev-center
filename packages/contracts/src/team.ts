import { z } from 'zod';
import { type AgentType, AgentTypeSchema } from './enums';

/**
 * Equipe de uma missão: cada membro é uma IA (CLI oficial instalada no computador do
 * próprio usuário) + um modelo + uma função. A mesma IA pode aparecer mais de uma vez
 * (ex.: Claude Opus como arquiteto e Claude Sonnet no frontend).
 */
export const TEAM_ROLE_KEYS = [
  'fullstack',
  'frontend',
  'backend',
  'uiux',
  'security',
  'data',
  'qa',
  'devops',
  'mobile',
  'architect',
  'reviewer',
  'docs',
  'custom',
] as const;
export const TeamRoleSchema = z.enum(TEAM_ROLE_KEYS);
export type TeamRole = z.infer<typeof TeamRoleSchema>;

export interface TeamRoleInfo {
  label: string;
  emoji: string;
  /** Foco da função — vai para as instruções do membro e para o orquestrador. */
  focus: string;
}

export const TEAM_ROLES: Record<TeamRole, TeamRoleInfo> = {
  fullstack: { label: 'Full-stack', emoji: '🧩', focus: 'implementação ponta a ponta (frontend, backend e testes) conforme a necessidade da tarefa' },
  frontend: { label: 'Frontend', emoji: '🖥️', focus: 'interfaces, componentes, estado no cliente, acessibilidade e integração com APIs' },
  backend: { label: 'Backend', emoji: '⚙️', focus: 'APIs, regras de negócio, persistência, integrações e desempenho no servidor' },
  uiux: { label: 'UI/UX', emoji: '🎨', focus: 'experiência do usuário, layout, design visual, consistência, responsividade e microinterações' },
  security: { label: 'Segurança', emoji: '🛡️', focus: 'vulnerabilidades (OWASP), validação de entrada, autenticação/autorização, segredos e dependências' },
  data: { label: 'Dados', emoji: '🗄️', focus: 'modelagem de dados, banco, migrações, consultas, ETL e qualidade de dados' },
  qa: { label: 'Testes / QA', emoji: '🧪', focus: 'testes automatizados (unitários, integração, e2e), casos de borda e verificação de regressões' },
  devops: { label: 'DevOps', emoji: '🚀', focus: 'build, CI, containers, configuração, scripts e observabilidade (sem deploy nem push)' },
  mobile: { label: 'Mobile', emoji: '📱', focus: 'aplicativos móveis, layout em telas pequenas e APIs nativas' },
  architect: { label: 'Arquitetura', emoji: '🏛️', focus: 'estrutura do código, decisões técnicas, padrões, contratos entre módulos e débitos técnicos' },
  reviewer: { label: 'Code review', emoji: '🔍', focus: 'revisão crítica de código: bugs, legibilidade, riscos e aderência ao pedido' },
  docs: { label: 'Documentação', emoji: '📝', focus: 'README, guias, comentários úteis, changelogs e exemplos de uso' },
  custom: { label: 'Personalizada', emoji: '✨', focus: '' },
};

/** Nome de modelo: aceito como argumento de linha de comando — só caracteres seguros. */
export const ModelNameSchema = z
  .string()
  .trim()
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/@-]{0,79}$/, 'Nome de modelo inválido (use letras, números, ponto, hífen, dois-pontos ou barra).');

/**
 * Sugestões de modelos por ferramenta. São apenas atalhos: o usuário pode digitar qualquer
 * modelo que a SUA conta da ferramenta disponibiliza. Vazio = padrão configurado na própria CLI.
 */
export const MODEL_SUGGESTIONS: Record<AgentType, Array<{ id: string; label: string }>> = {
  'claude-code': [
    { id: 'opus', label: 'Opus (mais capaz)' },
    { id: 'sonnet', label: 'Sonnet (equilíbrio)' },
    { id: 'haiku', label: 'Haiku (rápido)' },
    { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
    { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  ],
  codex: [
    { id: 'gpt-5-codex', label: 'GPT-5 Codex' },
    { id: 'gpt-5', label: 'GPT-5' },
    { id: 'o3', label: 'o3' },
  ],
  copilot: [
    { id: 'auto', label: 'Auto (Copilot escolhe)' },
    { id: 'claude-sonnet-5-5', label: 'Claude Sonnet (via Copilot)' },
    { id: 'gpt-5', label: 'GPT-5 (via Copilot)' },
  ],
  gemini: [
    { id: 'gemini-2.5-pro', label: 'Gemini 2.5 Pro' },
    { id: 'gemini-2.5-flash', label: 'Gemini 2.5 Flash' },
  ],
  cursor: [
    { id: 'auto', label: 'Auto' },
    { id: 'sonnet-4', label: 'Sonnet (via Cursor)' },
    { id: 'gpt-5', label: 'GPT-5 (via Cursor)' },
  ],
};

export const TeamMemberSchema = z.object({
  /** Identificador estável dentro da missão (m1, m2…). Gerado pelo servidor quando ausente. */
  id: z
    .string()
    .regex(/^[a-z0-9-]{1,20}$/)
    .optional(),
  agent: AgentTypeSchema,
  model: ModelNameSchema.nullable().optional(),
  role: TeamRoleSchema.default('fullstack'),
  /** Nome da função quando role = custom (ex.: "Especialista em pagamentos"). */
  customRole: z.string().trim().max(60).optional(),
  /** Detalhe opcional do foco (ex.: "React + Tailwind", "PostgreSQL"). */
  focus: z.string().trim().max(200).optional(),
});
export type TeamMemberInput = z.infer<typeof TeamMemberSchema>;
export type TeamMember = TeamMemberInput & { id: string };

export const TeamSchema = z.array(TeamMemberSchema).min(1).max(8);

export const OrchestratorSpecSchema = z.object({
  agent: AgentTypeSchema,
  model: ModelNameSchema.nullable().optional(),
});
export type OrchestratorSpec = z.infer<typeof OrchestratorSpecSchema>;

export function roleLabel(m: Pick<TeamMemberInput, 'role' | 'customRole'>): string {
  return m.role === 'custom' ? m.customRole || 'Personalizada' : TEAM_ROLES[m.role].label;
}

export function roleFocus(m: Pick<TeamMemberInput, 'role' | 'customRole' | 'focus'>): string {
  const base = m.role === 'custom' ? m.customRole ?? '' : TEAM_ROLES[m.role].focus;
  return [base, m.focus].filter(Boolean).join(' — ');
}

/** Normaliza a equipe: atribui ids m1..mN únicos. */
export function normalizeTeam(team: TeamMemberInput[]): TeamMember[] {
  const used = new Set<string>();
  return team.map((m, i) => {
    let id = m.id && !used.has(m.id) ? m.id : `m${i + 1}`;
    while (used.has(id)) id = `${id}x`;
    used.add(id);
    return { ...m, id, model: m.model || null };
  });
}

// ---------- Escopo de arquivos (paralelismo seguro entre membros) ----------

/** Normaliza um caminho de escopo: barras, minúsculas, sem ./, sem curingas finais. */
export function normalizeScopePath(p: string): string {
  return p
    .trim()
    .replace(/\\/g, '/')
    .replace(/^\.\/+/, '')
    .replace(/\/\*\*?(\/\*)?$/, '')
    .replace(/\*.*$/, '')
    .replace(/\/+$/, '')
    .toLowerCase();
}

/** Dois escopos colidem se algum caminho de um contém (ou é) um caminho do outro. Escopo vazio = projeto inteiro. */
export function scopesOverlap(a: readonly string[], b: readonly string[]): boolean {
  if (a.length === 0 || b.length === 0) return true;
  const na = a.map(normalizeScopePath);
  const nb = b.map(normalizeScopePath);
  if (na.some((x) => x === '') || nb.some((x) => x === '')) return true;
  return na.some((x) => nb.some((y) => x === y || x.startsWith(y + '/') || y.startsWith(x + '/')));
}

/** Arquivo pertence ao escopo? */
export function inScope(file: string, scope: readonly string[]): boolean {
  const f = normalizeScopePath(file);
  return scope.map(normalizeScopePath).some((s) => s === '' || f === s || f.startsWith(s + '/'));
}
