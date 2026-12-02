# Segurança — modelo de ameaças e controles

| Ameaça | Controle implementado | Onde |
|---|---|---|
| Servidor comprometido ordena ação destrutiva | Servidor só envia `projectId` e instruções; caminho, executável e flags são resolvidos localmente; tipos de leitura não podem pedir escrita; risco CRITICAL exige **confirmação na máquina** | `apps/desktop/src/core/tasks.ts`, `terminal.ts` |
| Path traversal / symlink / junction / UNC / ADS | `realpath` + verificação de contenção, bloqueio de raiz de disco, home, AppData, `.ssh`, `.claude`, `.codex`... | `packages/security/src/paths.ts` |
| Vazamento de credenciais | Redação em 16 padrões (chaves Anthropic/OpenAI/GitHub/AWS, JWT, Bearer, URLs com senha, PEM...) aplicada no Desktop **e** na API; auth dos CLIs lê só `loggedIn/authMethod` (e-mail/org descartados); token do dispositivo cifrado com DPAPI (`safeStorage`) | `redact.ts`, adaptadores, `store.ts` |
| Prompt injection em arquivos/issues | Preâmbulo de política confiável; saídas de outros agentes delimitadas como `<untrusted>`; detecção heurística marca etapas para aprovação humana; planos de LLM passam por `hardenPlan` | `injection.ts`, `nexus/planner.ts`, `instructions.ts` |
| Agente executando operação sensível | Claude: `--permission-mode plan/acceptEdits` (nunca bypass) + lista explícita de comandos de teste; Codex: sandbox `read-only/workspace-write` (nunca danger-full-access); Cursor: só tarefas de escrita | adaptadores |
| CSRF / sequestro de sessão | Cookie httpOnly SameSite=Lax, token opaco com hash, cabeçalho `X-ADC-Client` obrigatório em mutações, verificação de Origin no WebSocket | `auth.guard.ts`, `web.gateway.ts` |
| Dispositivo roubado / colaborador desligado | Revogação imediata (desconecta, cancela tarefas, invalida token); bloqueio de usuário revoga sessões e derruba dispositivos | `devices.service.ts`, `admin.controller.ts` |
| Acesso entre usuários | Toda consulta filtra por `userId`; eventos de tarefa/sessão validam dono e dispositivo | serviços e gateways |
| Loop/runaway de agente | Timeout por tarefa, watchdog no servidor, tentativas limitadas, parada de emergência local | política + `nexus.service.ts` |
| Abuso de endpoints públicos | Rate limiting (pareamento/login), payload máx. 1 MB, schemas zod | `@nestjs/throttler`, `main.ts` |

## Pendências antes de produção ampla

1. Revisão de segurança independente do Desktop Agent (componente privilegiado).
2. Assinatura de código (certificado EV) e servidor de atualizações (`electron-builder` já configurado com `verifyUpdateCodeSignature`).
3. TLS terminado em proxy reverso; `COOKIE_SECURE=true`; `ADC_ALLOWED_SERVERS` no build corporativo do Desktop.
4. Validar termos de uso de Anthropic, OpenAI e Cursor para automação corporativa.
