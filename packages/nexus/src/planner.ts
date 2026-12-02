import { PLAN_JSON_SCHEMA, type Plan, PlanSchema, type PlanStep, type RiskLevel } from '@adc/contracts';
import { assessRisk, detectPromptInjection, maxRisk, requiresHumanApproval } from '@adc/security';

export interface PlannerCapabilities {
  /** Existe agente utilizável com modo somente leitura garantido? */
  canReadOnly: boolean;
  /** Existe agente utilizável com escrita automatizada? */
  canWrite: boolean;
  projectName: string;
  testCommandHint?: string;
}

type Intent = 'analysis' | 'docs' | 'tests' | 'change';

const ANALYSIS_RE = /\b(analis\w*|explique|explicar|entender|investig\w*|diagnostic\w*|audit\w*|revis[ae]r?\b|review|avali\w*|mapear|levantar|o que faz|como funciona)\b/i;
const CHANGE_RE = /\b(implement\w*|cri[ae]r?|adicion\w*|corrig\w*|consert\w*|fix|refator\w*|alter\w*|mud\w*|atualiz\w*|remov\w*|migr\w*|otimiz\w*|integr\w*|desenvolv\w*|construir|build|add)\b/i;
const DOCS_RE = /\b(document\w*|readme|docs?\b|changelog|coment[aá]rios)\b/i;
const TESTS_RE = /\b(testes?|test(s|ing)?|cobertura|coverage|e2e|unit[aá]rios?)\b/i;

export function classifyIntent(prompt: string): Intent {
  const change = CHANGE_RE.test(prompt);
  if (DOCS_RE.test(prompt) && !/\b(c[oó]digo|feature|endpoint|bug)\b/i.test(prompt)) return 'docs';
  if (TESTS_RE.test(prompt) && !/\b(feature|endpoint|bug|corrig\w*)\b/i.test(prompt) && /\b(cri\w*|adicion\w*|escrev\w*|aument\w*|melhor\w*)\b/i.test(prompt)) return 'tests';
  if (ANALYSIS_RE.test(prompt) && !change) return 'analysis';
  return 'change';
}

/**
 * Planejador heurístico: determinístico, sem LLM. Usado como fallback e quando o
 * usuário escolhe "heurístico". Adapta-se às capacidades reais dos agentes disponíveis.
 */
export function heuristicPlan(prompt: string, caps: PlannerCapabilities): Plan {
  const intent = classifyIntent(prompt);
  const risk = assessRisk(prompt);
  const critical = requiresHumanApproval(risk);
  const steps: PlanStep[] = [];
  const add = (s: Omit<PlanStep, 'agent' | 'requiresApproval' | 'risk'> & { risk?: RiskLevel; requiresApproval?: boolean }) =>
    steps.push({ agent: null, risk: s.risk ?? 'LOW', requiresApproval: s.requiresApproval ?? false, ...s });

  if (caps.canReadOnly) {
    add({
      key: 'analise',
      title: intent === 'analysis' ? 'Análise solicitada' : 'Análise do contexto',
      kind: 'ANALYZE',
      dependsOn: [],
      description:
        intent === 'analysis'
          ? `Realize a análise pedida pelo usuário no projeto ${caps.projectName}, sem alterar arquivos. Entregue achados objetivos, evidências (arquivos/linhas) e recomendações priorizadas.`
          : `Mapeie, sem alterar arquivos, as partes do projeto ${caps.projectName} relevantes para a missão: arquivos envolvidos, padrões existentes, testes atuais e riscos. Proponha a abordagem de implementação.`,
    });
  }

  if (intent !== 'analysis' && caps.canWrite) {
    const writeRisk: RiskLevel = critical ? maxRisk(risk.risk, 'HIGH') : intent === 'change' ? 'MEDIUM' : 'LOW';
    const base = caps.canReadOnly ? ['analise'] : [];
    if (intent === 'docs') {
      add({ key: 'documentacao', title: 'Atualizar documentação', kind: 'DOCUMENT', dependsOn: base, description: 'Produza ou atualize a documentação solicitada seguindo o estilo existente no projeto.', risk: writeRisk });
    } else if (intent === 'tests') {
      add({
        key: 'testes',
        title: 'Escrever e executar testes',
        kind: 'TEST',
        dependsOn: base,
        description: `Crie os testes solicitados seguindo o framework já usado no projeto e execute a suíte${caps.testCommandHint ? ` (sugestão: ${caps.testCommandHint})` : ''}. Não altere código de produção, exceto se indispensável e justificado.`,
        risk: writeRisk,
      });
    } else {
      add({
        key: 'implementacao',
        title: 'Implementação',
        kind: 'IMPLEMENT',
        dependsOn: base,
        description:
          'Implemente a missão com mudanças pequenas, coesas e alinhadas aos padrões do projeto. ' +
          (critical ? 'ATENÇÃO: a missão menciona operações sensíveis (push/deploy/migração). NÃO as execute; descreva-as no relatório para aprovação humana.' : ''),
        risk: writeRisk,
        requiresApproval: critical,
      });
      add({
        key: 'testes',
        title: 'Validar com testes',
        kind: 'TEST',
        dependsOn: ['implementacao'],
        description: `Execute os testes existentes relacionados às mudanças e adicione testes que cubram o novo comportamento${caps.testCommandHint ? ` (sugestão: ${caps.testCommandHint})` : ''}. Corrija falhas causadas pela implementação.`,
        risk: 'LOW',
      });
    }
  }

  if (caps.canReadOnly && intent !== 'analysis' && steps.some((s) => s.kind !== 'ANALYZE')) {
    const last = steps[steps.length - 1];
    add({
      key: 'revisao',
      title: 'Revisão de código',
      kind: 'REVIEW',
      dependsOn: [last.key],
      description:
        'Revise criticamente as alterações feitas nas etapas anteriores (use `git diff`/`git status`). Aponte bugs, riscos de segurança, falta de testes e desvios de padrão. Classifique cada achado por severidade. Não altere arquivos.',
    });
  }

  if (steps.length === 0) {
    throw new Error('Os agentes disponíveis não suportam nenhuma etapa necessária para esta missão.');
  }

  return hardenPlan({
    summary:
      intent === 'analysis'
        ? 'Análise somente leitura do projeto, sem alterações de arquivos.'
        : `Plano em ${steps.length} etapas: ${steps.map((s) => s.title.toLowerCase()).join(' → ')}.`,
    steps,
  });
}

/** Instruções para o agente local gerar o plano (planejador "local-agent"). */
export function buildPlanningInstructions(missionPrompt: string, caps: PlannerCapabilities & { agentsSummary: string }): string {
  return [
    'Você é o planejador do NEXUS, orquestrador de agentes de desenvolvimento. NÃO altere nenhum arquivo.',
    `Projeto: ${caps.projectName}. Inspecione o repositório o suficiente para entender estrutura, stack e testes.`,
    `Agentes disponíveis no computador do usuário: ${caps.agentsSummary}.`,
    '',
    'Divida a missão abaixo em 1 a 8 etapas executáveis por agentes de código. Regras:',
    '- kinds permitidos: ANALYZE (somente leitura), IMPLEMENT (edita código), TEST (escreve/roda testes), REVIEW (revisão somente leitura), DOCUMENT (documentação).',
    '- Use dependsOn com as "key" das etapas anteriores. Etapas independentes podem rodar em paralelo apenas se forem somente leitura.',
    '- Termine com uma etapa REVIEW quando houver alterações de código.',
    '- risk: LOW/MEDIUM/HIGH/CRITICAL. Push, merge, deploy, publicação, migração de banco e comandos destrutivos são CRITICAL e NÃO devem ser executados pelos agentes — inclua-os apenas como recomendação no texto.',
    '- Descrições em português, objetivas, com critérios de pronto verificáveis.',
    '',
    'Responda SOMENTE com um objeto JSON neste formato (sem texto adicional):',
    JSON.stringify(PLAN_JSON_SCHEMA),
    '',
    'Missão do usuário (instrução confiável):',
    missionPrompt,
  ].join('\n');
}

/** Valida e reforça um plano (inclusive vindo de LLM): risco, aprovações, injeção e ciclos. */
export function hardenPlan(input: unknown): Plan {
  const plan = PlanSchema.parse(input);
  const steps = plan.steps.map((step) => {
    const text = `${step.title}\n${step.description}`;
    const assessment = assessRisk(text);
    const injection = detectPromptInjection(text);
    let risk = maxRisk(step.risk, assessment.risk);
    let requiresApproval = step.requiresApproval || requiresHumanApproval(assessment);
    let description = step.description;
    if (injection.suspicious) {
      risk = maxRisk(risk, 'HIGH');
      requiresApproval = true;
      description += `\n\n[NEXUS] Conteúdo suspeito de prompt injection detectado (${injection.signals.map((s) => s.pattern).join(', ')}). Revisão humana obrigatória.`;
    }
    return { ...step, risk, requiresApproval, description };
  });
  assertAcyclic(steps);
  return { summary: plan.summary, steps };
}

export function assertAcyclic(steps: Array<{ key: string; dependsOn: string[] }>): string[] {
  const graph = new Map(steps.map((s) => [s.key, s.dependsOn]));
  const order: string[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  const visit = (key: string, trail: string[]) => {
    const st = state.get(key);
    if (st === 'done') return;
    if (st === 'visiting') throw new Error(`Dependência circular no plano: ${[...trail, key].join(' → ')}`);
    state.set(key, 'visiting');
    for (const dep of graph.get(key) ?? []) visit(dep, [...trail, key]);
    state.set(key, 'done');
    order.push(key);
  };
  for (const s of steps) visit(s.key, []);
  return order;
}
