import { z } from 'zod';
import { AgentTypeSchema, RiskLevelSchema, TaskKindSchema } from './enums';

export const PlanStepSchema = z.object({
  key: z
    .string()
    .min(1)
    .max(40)
    .regex(/^[a-z0-9-]+$/, 'chave deve conter apenas a-z, 0-9 e hífen'),
  title: z.string().min(3).max(120),
  description: z.string().min(3).max(4000),
  kind: TaskKindSchema.exclude(['PLAN']),
  agent: AgentTypeSchema.nullable().default(null),
  dependsOn: z.array(z.string()).max(12).default([]),
  risk: RiskLevelSchema.default('LOW'),
  requiresApproval: z.boolean().default(false),
});
export type PlanStep = z.infer<typeof PlanStepSchema>;

export const PlanSchema = z
  .object({
    summary: z.string().min(3).max(2000),
    steps: z.array(PlanStepSchema).min(1).max(12),
  })
  .superRefine((plan, ctx) => {
    const keys = new Set<string>();
    for (const step of plan.steps) {
      if (keys.has(step.key)) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, message: `chave duplicada: ${step.key}` });
      }
      keys.add(step.key);
    }
    for (const step of plan.steps) {
      for (const dep of step.dependsOn) {
        if (!keys.has(dep)) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `dependência desconhecida: ${dep}` });
        }
        if (dep === step.key) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, message: `etapa depende de si mesma: ${dep}` });
        }
      }
    }
  });
export type Plan = z.infer<typeof PlanSchema>;

/** JSON Schema enviado aos agentes locais quando suportam saída estruturada. */
export const PLAN_JSON_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'steps'],
  properties: {
    summary: { type: 'string' },
    steps: {
      type: 'array',
      minItems: 1,
      maxItems: 12,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['key', 'title', 'description', 'kind', 'dependsOn', 'risk'],
        properties: {
          key: { type: 'string', pattern: '^[a-z0-9-]+$' },
          title: { type: 'string' },
          description: { type: 'string' },
          kind: { type: 'string', enum: ['ANALYZE', 'IMPLEMENT', 'TEST', 'REVIEW', 'DOCUMENT'] },
          dependsOn: { type: 'array', items: { type: 'string' } },
          risk: { type: 'string', enum: ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] },
        },
      },
    },
  },
} as const;
