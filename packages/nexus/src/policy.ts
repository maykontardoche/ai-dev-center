import { type ExecutionMode, type RiskLevel, type TaskKind, WRITE_TASK_KINDS } from '@adc/contracts';
import { riskAtLeast } from '@adc/security';

export interface StepPolicyInput {
  kind: TaskKind;
  risk: RiskLevel;
  requiresApproval: boolean;
}

/**
 * Aprovação do plano (spec 8 — Modos de operação):
 *  - Supervisionado: sempre.
 *  - Híbrido: quando alguma etapa é de risco alto/crítico ou exige aprovação.
 *  - Autônomo: nunca para o plano (etapas críticas continuam exigindo aprovação).
 */
export function planNeedsApproval(mode: ExecutionMode, steps: StepPolicyInput[]): boolean {
  if (mode === 'SUPERVISED') return true;
  if (mode === 'AUTONOMOUS') return false;
  return steps.some((s) => s.requiresApproval || riskAtLeast(s.risk, 'HIGH'));
}

/** Aprovação antes de executar uma etapa. Políticas críticas valem em QUALQUER modo. */
export function stepNeedsApproval(mode: ExecutionMode, step: StepPolicyInput): boolean {
  if (step.requiresApproval || step.risk === 'CRITICAL') return true;
  switch (mode) {
    case 'SUPERVISED':
      return WRITE_TASK_KINDS.includes(step.kind) || riskAtLeast(step.risk, 'MEDIUM');
    case 'HYBRID':
      return riskAtLeast(step.risk, 'HIGH');
    case 'AUTONOMOUS':
      return false;
  }
}

/** Confirmação adicional no próprio computador do usuário (defesa em profundidade). */
export function requiresLocalConfirmation(step: StepPolicyInput): boolean {
  return step.risk === 'CRITICAL';
}
