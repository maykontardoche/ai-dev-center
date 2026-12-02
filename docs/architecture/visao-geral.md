# Arquitetura

## Componentes e fronteiras

| Componente | Responsabilidade | Nunca faz |
|---|---|---|
| **Web** (`apps/web`) | UI; fala com a API por proxy de mesma origem (`/api/v1`) e com o gateway `/web` | Recebe tokens de CLIs ou conteúdo de arquivos |
| **API** (`apps/api`) | Identidade, RBAC, pareamento, projetos, auditoria, retransmissão de terminal | Executa comandos ou acessa o disco dos colaboradores |
| **NEXUS** (`packages/nexus` + `apps/api/src/modules/nexus`) | Planeja, roteia, aplica políticas, escalona o DAG, consolida | Escolhe agente indisponível, eleva privilégios |
| **Desktop Agent** (`apps/desktop`) | Detecta ferramentas, revalida cada tarefa, executa, transmite eventos redigidos | Aceita caminhos ou comandos do servidor |

O NEXUS roda dentro do processo da API, com a fila BullMQ (`nexus-dispatch`). Para escalar, o worker pode ser separado (mesma fila) e o Socket.IO ganha `@socket.io/redis-adapter` + presença em Redis.

## Fluxo de uma missão

1. `POST /missions` → valida dono, dispositivo online, política e prontidão (≥1 agente utilizável).
2. Planejamento: tarefa `PLAN` somente leitura enviada ao agente local (saída JSON validada com zod e "endurecida": risco, injeção, ciclos). Falhou? Planejador heurístico.
3. Roteamento por etapa (capacidade + preferência + política). Se alguma etapa não tem agente compatível, **nada é executado** e o motivo é explicado.
4. Aprovação de plano conforme o modo. Etapas críticas exigem aprovação em qualquer modo.
5. `computeSchedule` libera etapas prontas: leituras em paralelo, no máximo uma escrita por workspace.
6. Despacho idempotente (`jobId = <tarefa>-<tentativa>`), com ack do Desktop Agent; offline → espera ~10 min.
7. Desktop revalida, cria/reusa worktree `nexus/<missão>`, executa e transmite eventos.
8. Conclusão → próximas etapas; falha recuperável → nova tentativa (limite da política); dependentes de falhas são cancelados.
9. Relatório final consolidado; merge/push nunca automáticos.

## Protocolo em tempo real

Eventos versionados (`PROTOCOL_VERSION`) definidos em `packages/contracts/src/realtime.ts`. Cada payload é validado com zod e autorizado pelo escopo do dispositivo (uma tarefa só pode ser atualizada pelo dispositivo ao qual foi atribuída — violações viram `security.task_scope_violation` na auditoria).

## Modelo de dados

`packages/database/prisma/schema.prisma`: User, UserSession, DevicePairing, Device, AgentInstallation, Project, **Mission** (adição: agrupa tarefas em DAG), Task, TaskEvent, Approval, AgentSession, AuditLog, OrgPolicy, Notification. Nenhum segredo em claro — tokens apenas como SHA-256.
