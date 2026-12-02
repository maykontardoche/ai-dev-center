# AI Dev Center · NEXUS

[![CI](https://github.com/maykontardoche/ai-dev-center/actions/workflows/ci.yml/badge.svg)](https://github.com/maykontardoche/ai-dev-center/actions/workflows/ci.yml)
[![Licença: MIT](https://img.shields.io/badge/licen%C3%A7a-MIT-violet.svg)](LICENSE)
[![PRs bem-vindos](https://img.shields.io/badge/PRs-bem--vindos-brightgreen.svg)](CONTRIBUTING.md)
![Node 22+](https://img.shields.io/badge/node-%3E%3D22-339933.svg)

Orquestrador open source de **equipes de IAs de desenvolvimento**. Uma IA orquestradora comanda uma equipe — **Claude Code, OpenAI Codex, GitHub Copilot, Gemini CLI e Cursor**, cada uma com o modelo e a função que você escolher — trabalhando **em paralelo, no seu computador, com as suas próprias credenciais**. Você acompanha tudo ao vivo pelo navegador.

> A plataforma central coordena. O computador do colaborador executa. As credenciais pertencem ao colaborador. As permissões sempre limitam o que o agente pode fazer.

```
 Painel Web (Next.js :3100) ──HTTPS/WSS──► API + NEXUS (NestJS :4000) ──► PostgreSQL · Redis/BullMQ
                                                    ▲
                                   WSS iniciado pelo computador (sem portas abertas)
                                                    │
                               Desktop Agent (Electron/CLI) ── Claude · Codex · Copilot · Gemini · Cursor · node-pty
```

## Destaques

- **Equipe configurável**: monte o time com **IA + modelo + função** de cada membro (Frontend, Backend, UI/UX, Segurança, Dados, QA, DevOps, Mobile, Arquitetura, Code review, Docs ou função personalizada). A mesma IA pode entrar várias vezes com modelos diferentes (ex.: Claude Opus orquestrando, Claude Sonnet no frontend, Claude Haiku na segurança). Equipes prontas e "salvar como minha equipe padrão".
- **Orquestrador IA**: uma IA comanda a missão em rodadas — lê o projeto, divide o trabalho por função, **coloca todos para trabalhar em paralelo**, confere o resultado (arquivos e diff) e manda corrigir até concluir.
- **Paralelismo real e seguro**: cada tarefa declara os arquivos/pastas sob sua responsabilidade; escritas com escopos disjuntos rodam ao mesmo tempo no mesmo worktree, e escritas que colidem são serializadas.
- **As IAs se enxergam**: o Desktop Agent mantém `.nexus/TEAM.md` ao vivo (o que cada colega está fazendo e quais arquivos são dele), excluído do Git. Validado: Codex leu o quadro e ajustou o próprio trabalho ao que o frontend e o QA já tinham feito.
- **5 IAs suportadas**: Claude Code, OpenAI Codex, **GitHub Copilot CLI**, **Gemini CLI** e Cursor CLI — cada uma com capacidades sondadas no `--help` real e modo somente leitura imposto pela própria ferramenta.
- **Uso individual (sem compartilhar IA)**: cada missão só executa no computador do próprio usuário, com as credenciais/assinatura dele. O servidor recusa missões em dispositivos de outra pessoa.
- **Sala "Ao vivo" multiprojeto** (`/live`): um card por projeto em andamento (todos do mesmo tamanho), com orquestrador, equipe e atividade em tempo real; ao entrar (`/live/<projeto>`), raias de mesmo tamanho para cada membro, com função, modelo e arquivos.
- **Alertas sonoros**: aprovação pendente (ding-dong), aprovar, recusar, delegação, conclusão e falha — com botão de mudo no topo.
- **Projetos criados pelo navegador**: escolha pasta de trabalho, nome e modelo (Node, Python, site, vazio) — o Desktop Agent cria a pasta, inicializa o Git e cadastra o projeto.

Validação ponta a ponta (dez/2026): equipe Claude Opus (orquestrador) + Codex (backend) + Claude Sonnet (frontend) + Copilot (QA) + Claude Haiku (segurança) construiu um app de tarefas com API, frontend e **61/61 testes passando**; Frontend, QA e Segurança iniciaram no mesmo segundo.

## O que já funciona (validado ponta a ponta)

- **Missão real executada por agentes reais**: Claude Code planejou (JSON estruturado), implementou e rodou `npm test`; Codex fez a revisão cruzada — tudo em um *git worktree* isolado, com o `master` intocado.
- **Identidade**: OIDC corporativo (Entra ID / Google / Keycloak, com PKCE) + login de desenvolvimento; sessões revogáveis (hash no banco), RBAC (Admin/Desenvolvedor/Auditor), proteção CSRF.
- **Pareamento de dispositivos** no estilo *device code* (RFC 8628): código curto, aprovação no painel, token entregue uma única vez, rotação automática a cada 7 dias, revogação imediata.
- **Adaptadores** com capacidades **sondadas no `--help` real** da ferramenta instalada (nada é presumido). Cursor Desktop e Cursor CLI detectados separadamente.
- **NEXUS**: planejador por IA local com *fallback* heurístico, roteamento por capacidade, 3 modos (supervisionado/híbrido/autônomo), aprovações humanas, DAG com paralelismo seguro (uma escrita por vez), fila BullMQ idempotente, retentativas limitadas, *watchdog*, reconciliação após reconexão e relatório final.
- **Terminal real** (node-pty + xterm.js) no painel e no app, com reanexação ao processo local e sem persistir saída no servidor.
- **Segurança**: redação de segredos (local + servidor), proteção contra *path traversal*/symlinks/junctions/UNC, classificação de risco de comandos, defesa contra *prompt injection*, confirmação local para operações críticas, parada de emergência, auditoria completa.
- **Administração**: saúde dos serviços, métricas, usuários (bloqueio desconecta tudo), dispositivos, política corporativa empurrada aos agentes, auditoria paginada.

## Início rápido (Windows)

Pré-requisitos: Node 22+, pnpm 12 (`corepack enable`), Docker Desktop, Git e **pelo menos um** agente autenticado (`claude auth login`, `codex login`, `copilot login`, `gemini` ou `cursor-agent login`).

```powershell
copy .env.example .env          # gere um SESSION_SECRET forte
pnpm setup                       # instala, sobe Postgres/Redis, compila pacotes, migra e popula
pnpm --filter @adc/api build; pnpm --filter @adc/api start     # API em :4000
pnpm --filter @adc/web build; pnpm --filter @adc/web start     # Painel em :3100
pnpm --filter @adc/desktop dev                                  # App Desktop (Electron)
```

Abra http://localhost:3100, entre (o primeiro usuário vira **Administrador**), e no app Desktop informe `http://localhost:4000` para parear. Autorize uma pasta de projeto e lance uma missão em **NEXUS**.

Modo headless (CI, Linux, diagnóstico): `node apps/desktop/dist/cli.js pair|add-project|detect|run|status|unpair`.

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `apps/web` | Painel Next.js 15 + Tailwind 4 (dashboard, NEXUS, missões ao vivo, aprovações, terminal, admin, auditoria) |
| `apps/api` | NestJS 11: REST `/api/v1`, gateways Socket.IO `/device` e `/web`, NEXUS + BullMQ |
| `apps/desktop` | Desktop Agent: núcleo independente de UI (`src/core`), casca Electron e CLI `adc-agent` |
| `packages/contracts` | Schemas zod e eventos versionados compartilhados |
| `packages/security` | Redação, caminhos, risco de comandos, *prompt injection*, tokens |
| `packages/agent-core`, `agent-claude`, `agent-codex`, `agent-copilot`, `agent-gemini`, `agent-cursor` | Contrato e adaptadores das IAs |
| `packages/nexus` | Planejamento, roteamento, políticas e escalonamento (lógica pura, testada) |
| `packages/database` | Prisma (schema, migrações e seed) |
| `docs/` | Arquitetura, segurança, integrações, operação e **melhorias sugeridas** |

## Qualidade

```powershell
pnpm test        # 73 testes unitários (segurança, NEXUS/equipe/paralelismo, parsers dos 5 agentes)
pnpm typecheck   # todos os pacotes e apps
```

Veja [`docs/MELHORIAS.md`](docs/MELHORIAS.md) para o roadmap proposto e [`docs/deployment/operacao.md`](docs/deployment/operacao.md) para instalação, operação e recuperação.

## Contribuindo

Contribuições são muito bem-vindas — novas IAs, testes, suporte a macOS/Linux, UX, traduções e documentação. Comece por:

1. [`CONTRIBUTING.md`](CONTRIBUTING.md) — princípios, ambiente, padrões e fluxo de PR;
2. [`docs/contributing/novo-agente.md`](docs/contributing/novo-agente.md) — como adicionar uma nova IA;
3. issues marcadas com [`good first issue`](https://github.com/maykontardoche/ai-dev-center/labels/good%20first%20issue).

Ao participar, você concorda com o [Código de Conduta](CODE_OF_CONDUCT.md). Encontrou uma vulnerabilidade? Siga a [Política de Segurança](SECURITY.md) (relato privado).

## Licença

[MIT](LICENSE) © maykontardoche e contribuidores.

> Este projeto integra ferramentas de terceiros apenas pelas suas CLIs oficiais. Cada pessoa usa a própria conta/assinatura de cada ferramenta e é responsável por cumprir os termos de uso de cada fornecedor. Claude, Codex, GitHub Copilot, Gemini e Cursor são marcas de seus respectivos donos; este projeto não é afiliado a eles.

---

## English

**AI Dev Center (NEXUS)** is an open-source orchestrator for **teams of AI coding agents**. An orchestrator AI (e.g. Claude Code) leads a team you configure — each member is an AI tool (**Claude Code, OpenAI Codex, GitHub Copilot CLI, Gemini CLI, Cursor CLI**) + a model + a role (frontend, backend, security, data, UI/UX, QA…). Members work **in parallel** on disjoint file scopes inside an isolated git worktree and see each other through a live team board (`.nexus/TEAM.md`). Everything runs **on the user's own machine with their own credentials** — the server only coordinates (Next.js web panel, NestJS + BullMQ API, Electron/CLI desktop agent). Human approvals, secret redaction, path-traversal protection and prompt-injection defenses are built in.

Quick start: `cp .env.example .env && pnpm setup`, then start the API, the web panel and the desktop agent (see above). Contributions in English are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md).