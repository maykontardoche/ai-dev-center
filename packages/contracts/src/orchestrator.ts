import { z } from 'zod';
import { AgentTypeSchema } from './enums';

/**
 * Decisão de uma rodada do orquestrador IA. O orquestrador lê o projeto (somente leitura),
 * avalia o trabalho dos agentes executores e decide o próximo passo.
 */
export const OrchestratorTaskSchema = z.object({
  id: z.string().min(1).max(30),
  /** Id do membro da equipe (m1, m2…). `agent` é aceito por compatibilidade. */
  member: z.string().min(1).max(40).optional(),
  agent: z.string().max(40).optional(),
  kind: z.enum(['ANALYZE', 'IMPLEMENT', 'TEST', 'REVIEW', 'DOCUMENT']),
  title: z.string().min(3).max(120),
  instructions: z.string().min(10).max(6000),
  dependsOn: z.array(z.string()).max(6).default([]),
  /** Arquivos/pastas que a tarefa vai alterar — permite escrita em paralelo sem conflito. */
  files: z.array(z.string().max(200)).max(20).default([]),
});
export type OrchestratorTask = z.infer<typeof OrchestratorTaskSchema>;

export const OrchestratorDecisionSchema = z.object({
  /** Raciocínio resumido, exibido ao vivo na sala de comando. */
  thinking: z.string().min(1).max(3000),
  status: z.enum(['continue', 'done', 'blocked']),
  /** Mensagem do orquestrador para o usuário (resumo da rodada ou resultado final). */
  message: z.string().min(1).max(8000),
  tasks: z.array(OrchestratorTaskSchema).max(8).default([]),
});
export type OrchestratorDecision = z.infer<typeof OrchestratorDecisionSchema>;

export const ORCHESTRATOR_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['thinking', 'status', 'message', 'tasks'],
  properties: {
    thinking: { type: 'string' },
    status: { type: 'string', enum: ['continue', 'done', 'blocked'] },
    message: { type: 'string' },
    tasks: {
      type: 'array',
      maxItems: 8,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'member', 'kind', 'title', 'instructions', 'dependsOn', 'files'],
        properties: {
          id: { type: 'string' },
          member: { type: 'string' },
          kind: { type: 'string', enum: ['ANALYZE', 'IMPLEMENT', 'TEST', 'REVIEW', 'DOCUMENT'] },
          title: { type: 'string' },
          instructions: { type: 'string' },
          dependsOn: { type: 'array', items: { type: 'string' } },
          files: { type: 'array', items: { type: 'string' } },
        },
      },
    },
  },
} as const;

// ---------- Workspace: criação/importação de projetos pelo navegador ----------

export const ProjectTemplateSchema = z.enum(['empty', 'node', 'python', 'web']);
export type ProjectTemplate = z.infer<typeof ProjectTemplateSchema>;

export const PROJECT_TEMPLATE_LABELS: Record<ProjectTemplate, string> = {
  empty: 'Vazio (só README e Git)',
  node: 'Node.js / TypeScript',
  python: 'Python',
  web: 'Site estático (HTML/CSS/JS)',
};

export const PROJECT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;

export const CreateWorkspaceProjectSchema = z.object({
  rootId: z.string().min(1).max(64),
  name: z.string().regex(PROJECT_NAME_RE, 'Use letras, números, ponto, hífen ou underline (até 64).'),
  template: ProjectTemplateSchema.default('empty'),
  gitInit: z.boolean().default(true),
  description: z.string().max(500).optional(),
});
export type CreateWorkspaceProjectInput = z.infer<typeof CreateWorkspaceProjectSchema>;

export const ImportWorkspaceProjectSchema = z.object({
  rootId: z.string().min(1).max(64),
  folder: z.string().regex(PROJECT_NAME_RE, 'Nome de pasta inválido.'),
});
export type ImportWorkspaceProjectInput = z.infer<typeof ImportWorkspaceProjectSchema>;

export const AddWorkspaceRootSchema = z.object({
  /** Caminho sugerido pelo usuário; SEMPRE confirmado no computador local. Vazio = abre seletor de pastas. */
  path: z.string().max(400).optional(),
});

export const WorkspaceListingSchema = z.object({
  roots: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      pathDisplay: z.string(),
      entries: z.array(z.object({ name: z.string(), isGitRepo: z.boolean(), authorized: z.boolean() })),
    }),
  ),
});
export type WorkspaceListing = z.infer<typeof WorkspaceListingSchema>;
