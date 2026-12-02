# Instalação, operação e recuperação

## Servidor

| Variável | Produção |
|---|---|
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL 15+ gerenciado; Redis com `maxmemory-policy noeviction` |
| `SESSION_SECRET` | 48+ bytes aleatórios, em cofre |
| `WEB_ORIGIN` | URL HTTPS do painel |
| `COOKIE_SECURE` | `true` |
| `AUTH_DEV_LOGIN` | **`false`** (a API se recusa a iniciar com `true` em produção) |
| `OIDC_*` | Entra ID: issuer `https://login.microsoftonline.com/<tenant>/v2.0`, redirect `https://<api>/api/v1/auth/oidc/callback` |
| `ALLOWED_EMAIL_DOMAINS` | domínio(s) da empresa |

Implantação: `pnpm build` → `pnpm db:deploy` → `node apps/api/dist/main.js` e `next start` atrás de um proxy TLS (WebSocket habilitado em `/socket.io`). Healthcheck: `GET /api/v1/health`.

## Desktop Agent

- Build do instalador: `pnpm --filter @adc/desktop dist:win` (NSIS por usuário, sem elevação). Assine o executável e publique em `build.publish.url`.
- Defina `ADC_ALLOWED_SERVERS=https://api.suaempresa.com.br` no ambiente de build/execução para travar o servidor.
- Dados locais: `%APPDATA%\AI Dev Center` (`config.json` com token cifrado por DPAPI, `logs/` com 14 dias, `worktrees/`).

## Operação

- **Admin → Visão geral**: saúde de API/Postgres/Redis/fila, dispositivos online, tarefas ativas.
- **Política corporativa**: agentes permitidos, modo padrão, autônomo on/off, duração, paralelismo, tentativas, terminal remoto, retenção de auditoria — enviada aos dispositivos online na hora.
- **Auditoria**: filtre por `security.` para eventos de segurança.

## Recuperação

| Situação | O que acontece / o que fazer |
|---|---|
| Computador desligado durante missão | Despacho aguarda ~10 min; depois a etapa falha com motivo claro. Use **Retomar** na missão. |
| Queda de rede com tarefa rodando | O processo local continua; eventos ficam em buffer e são reenviados na reconexão. |
| Desktop reiniciado no meio da tarefa | Na reconexão, `task.sync` marca a etapa como falha recuperável e o NEXUS tenta de novo (até o limite). |
| API reiniciada | Estado está no Postgres; jobs na fila Redis são retomados; tarefas presas são encerradas pelo watchdog. |
| Token do dispositivo expirado/revogado | O app volta para a tela de pareamento e apaga a credencial local. |
| Agente em loop | Timeout por tarefa + watchdog + botão de parada de emergência no app/bandeja. |
| Limpar worktrees antigos | `git worktree list` no projeto e `git worktree remove <caminho>` (branches `nexus/*`). |
