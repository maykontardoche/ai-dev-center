import { ACTIVE_TASK_STATUSES, type MissionStatus, scopesOverlap, type TaskKind, type TaskStatus, TERMINAL_TASK_STATUSES, WRITE_TASK_KINDS } from '@adc/contracts';

export interface SchedulableTask {
  id: string;
  key: string;
  kind: TaskKind;
  status: TaskStatus;
  dependsOn: string[];
  needsApproval: boolean;
  approved: boolean;
  /** Arquivos/pastas declarados pela tarefa. Vazio = projeto inteiro (escrita exclusiva). */
  scope?: string[];
}

export interface ScheduleDecision {
  dispatch: string[];
  requestApproval: string[];
  cancel: Array<{ id: string; reason: string }>;
}

/**
 * Decide o próximo passo de uma missão (DAG de tarefas):
 *  - tarefas cujas dependências falharam são canceladas;
 *  - tarefas prontas que exigem aprovação vão para AWAITING_APPROVAL;
 *  - tarefas prontas são despachadas respeitando o limite de paralelismo;
 *  - escritas concorrentes só quando os escopos declarados (arquivos/pastas) não se sobrepõem;
 *    escrita sem escopo é exclusiva no workspace (evita escrita concorrente — spec 8).
 */
export function computeSchedule(tasks: SchedulableTask[], opts: { maxParallel: number }): ScheduleDecision {
  const byKey = new Map(tasks.map((t) => [t.key, t]));
  const decision: ScheduleDecision = { dispatch: [], requestApproval: [], cancel: [] };

  const active = tasks.filter((t) => ACTIVE_TASK_STATUSES.includes(t.status));
  let slots = Math.max(0, opts.maxParallel - active.length);
  const writing: string[][] = active.filter((t) => WRITE_TASK_KINDS.includes(t.kind)).map((t) => t.scope ?? []);
  const canWrite = (scope: string[]) => writing.every((w) => !scopesOverlap(w, scope));

  for (const task of tasks) {
    if (task.status !== 'PLANNED' && task.status !== 'AWAITING_APPROVAL' && task.status !== 'BACKLOG') continue;
    const deps = task.dependsOn.map((k) => byKey.get(k));
    const failedDep = deps.find((d) => !d || d.status === 'FAILED' || d.status === 'CANCELLED');
    if (failedDep !== undefined) {
      decision.cancel.push({ id: task.id, reason: failedDep ? `Dependência "${failedDep.key}" não foi concluída.` : 'Dependência inexistente.' });
      continue;
    }
    if (task.status === 'BACKLOG') continue;
    const ready = deps.every((d) => d!.status === 'COMPLETED');
    if (!ready) continue;

    if (task.needsApproval && !task.approved) {
      if (task.status === 'PLANNED') decision.requestApproval.push(task.id);
      continue;
    }
    if (slots <= 0) continue;
    const isWrite = WRITE_TASK_KINDS.includes(task.kind);
    const scope = task.scope ?? [];
    if (isWrite && !canWrite(scope)) continue;
    decision.dispatch.push(task.id);
    slots--;
    if (isWrite) writing.push(scope);
  }
  return decision;
}

/** Estado agregado da missão a partir das tarefas. `null` = mantém o estado atual. */
export function deriveMissionStatus(tasks: Array<Pick<SchedulableTask, 'status'>>): MissionStatus | null {
  if (tasks.length === 0) return null;
  if (tasks.every((t) => TERMINAL_TASK_STATUSES.includes(t.status))) {
    if (tasks.every((t) => t.status === 'COMPLETED')) return 'COMPLETED';
    if (tasks.every((t) => t.status === 'CANCELLED')) return 'CANCELLED';
    return 'FAILED';
  }
  if (tasks.some((t) => ACTIVE_TASK_STATUSES.includes(t.status))) return 'RUNNING';
  if (tasks.some((t) => t.status === 'AWAITING_APPROVAL')) return 'AWAITING_APPROVAL';
  return 'RUNNING';
}

/** Status exibido enquanto a tarefa executa, conforme o tipo. */
export function runningStatusFor(kind: TaskKind): TaskStatus {
  if (kind === 'REVIEW') return 'IN_REVIEW';
  if (kind === 'TEST') return 'TESTING';
  return 'RUNNING';
}
