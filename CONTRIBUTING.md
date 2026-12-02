# Contribuindo com o AI Dev Center

Obrigado por querer ajudar! 🎉 O AI Dev Center é um orquestrador de IAs de desenvolvimento que roda **no computador de cada pessoa, com as credenciais dela**. Toda contribuição — código, testes, documentação, design, ideias e relatos de bug — é bem-vinda.

> 🇺🇸 English speakers are welcome too: issues and PRs in English are fine. See the [English summary](README.md#english).

## Sumário

- [Princípios do projeto](#princípios-do-projeto-leia-antes-de-codar)
- [Preparando o ambiente](#preparando-o-ambiente)
- [Mapa do código](#mapa-do-código)
- [Fluxo de contribuição](#fluxo-de-contribuição)
- [Padrões de código](#padrões-de-código)
- [Testes](#testes)
- [Contribuições muito bem-vindas](#contribuições-muito-bem-vindas)
- [Adicionando uma nova IA (adaptador)](#adicionando-uma-nova-ia-adaptador)

## Princípios do projeto (leia antes de codar)

Estas regras são inegociáveis — PRs que as violem não serão aceitos:

1. **Credenciais nunca saem do computador do usuário.** O servidor não guarda chaves de API, tokens de IA nem senhas de ferramentas.
2. **Cada pessoa usa a própria IA.** Nada de contas/assinaturas compartilhadas entre usuários (respeito aos termos dos fornecedores). Uma missão só executa no dispositivo do próprio dono.
3. **O servidor nunca envia caminhos ou comandos de shell ao desktop.** Ele envia apenas IDs e instruções; o Desktop Agent revalida tudo localmente.
4. **Somente interfaces oficiais das ferramentas.** Nada de automação de UI, engenharia reversa ou flags que desligam proteções (`--yolo`, `--dangerously-*`, `bypassPermissions`, `danger-full-access`).
5. **Capacidades são sondadas, não presumidas.** Um adaptador só declara "somente leitura" se a ferramenta instalada realmente impõe isso.
6. **Humano no controle.** Operações críticas pedem aprovação; aprovações são sempre decisão do usuário.
7. **Saídas são dados, não instruções.** Conteúdo vindo de agentes/arquivos é tratado como não confiável (prompt injection).

## Preparando o ambiente

Pré-requisitos: **Node 22+**, **pnpm 12** (`corepack enable`), **Docker Desktop**, **Git** e pelo menos uma IA instalada e autenticada (Claude Code, Codex, GitHub Copilot CLI, Gemini CLI ou Cursor CLI) — necessária só para testar execuções reais.

```bash
git clone https://github.com/maykontardoche/ai-dev-center.git
cd ai-dev-center
cp .env.example .env            # gere um SESSION_SECRET forte
pnpm setup                       # instala, sobe Postgres/Redis, compila pacotes, migra e popula

# em terminais separados
pnpm --filter @adc/api build && pnpm --filter @adc/api start      # API em :4000
pnpm --filter @adc/web dev                                         # Painel em :3100
pnpm --filter @adc/desktop dev                                     # Desktop Agent (Electron)
# ou, sem interface gráfica:
node apps/desktop/dist/cli.js pair && node apps/desktop/dist/cli.js run
```

Abra http://localhost:3100, entre com o login de desenvolvimento (o primeiro usuário vira Administrador), pareie o Desktop Agent e lance uma missão em **NEXUS**.

## Mapa do código

| Caminho | O que tem |
|---|---|
| `packages/contracts` | Schemas zod e eventos compartilhados (API, tempo real, equipe, orquestrador). **Comece por aqui.** |
| `packages/security` | Redação de segredos, validação de caminhos, risco de comandos, defesa contra prompt injection |
| `packages/agent-core` | Contrato `AgentAdapter` e a base `BaseCliAdapter` (processos, timeout, redação) |
| `packages/agent-*` | Um adaptador por IA: `claude`, `codex`, `copilot`, `gemini`, `cursor` |
| `packages/nexus` | Lógica pura do orquestrador: roteamento, escalonamento paralelo, planos, rodadas, equipe |
| `packages/database` | Prisma (schema, migrações e seed) |
| `apps/api` | NestJS: REST `/api/v1`, gateways Socket.IO, fila BullMQ do NEXUS |
| `apps/web` | Painel Next.js 15 + Tailwind 4 |
| `apps/desktop` | Desktop Agent: núcleo `src/core`, casca Electron e CLI |
| `docs/` | Arquitetura, segurança, integrações, operação e roadmap |

Leia também: [`docs/architecture/visao-geral.md`](docs/architecture/visao-geral.md) e [`docs/security/modelo-de-ameacas.md`](docs/security/modelo-de-ameacas.md).

## Fluxo de contribuição

1. **Procure ou abra uma issue** antes de mudanças grandes, para alinharmos a abordagem. Issues com `good first issue` são ótimas para começar.
2. **Faça um fork** e crie uma branch a partir de `main`: `feat/gemini-plan-mode`, `fix/live-card-overflow`, `docs/contributing-en`…
3. **Commits** no padrão [Conventional Commits](https://www.conventionalcommits.org/pt-br/): `feat(nexus): ...`, `fix(web): ...`, `docs: ...`, `test(security): ...`.
4. Antes do PR, rode localmente:
   ```bash
   pnpm typecheck && pnpm test
   ```
5. **Abra o Pull Request** preenchendo o modelo. Descreva o que mudou, como testou e o impacto em segurança.
6. Um mantenedor revisa; ajustes pedidos fazem parte do processo — não desanime! 💜

## Padrões de código

- **TypeScript estrito** em tudo; evite `any`. Valide fronteiras (HTTP, WebSocket, saída de CLIs) com **zod** em `packages/contracts`.
- Textos de interface e mensagens ao usuário em **português do Brasil**; nomes de código em inglês.
- Lógica de decisão do orquestrador fica em `packages/nexus` (pura e testável) — a API só orquestra I/O.
- Nada de segredos em logs, eventos ou banco: use `redactSecrets` e nunca retransmita conteúdo de arquivos lido pelas ferramentas.
- Migrações Prisma novas em `packages/database/prisma/migrations/<timestamp>_<nome>/migration.sql` (compatíveis com dados existentes).
- UI: use os componentes de `apps/web/src/components/ui.tsx` e os tokens de tema (`text-muted`, `border-line`…).

## Testes

```bash
pnpm test                         # todos os testes (vitest)
pnpm --filter @adc/nexus test     # só um pacote
```

- Mudou o orquestrador/escalonador? Adicione casos em `packages/nexus/src/nexus.test.ts`.
- Mudou segurança? `packages/security/src/security.test.ts`.
- Novo parser de IA? Use **linhas reais** da ferramenta (resumidas) como fixture, como em `packages/agent-copilot/src/parser.test.ts`.

## Contribuições muito bem-vindas

- 🤖 **Novas IAs** (Aider, OpenCode, Qwen Code, Amazon Q…) — veja a seção abaixo.
- 🧪 Testes de integração e E2E (Playwright) do painel e da API.
- 🍎🐧 Suporte e validação em **macOS e Linux** do Desktop Agent.
- 📦 Instalador assinado do Desktop Agent e atualização automática.
- 🌎 Tradução da interface (i18n) e documentação em inglês.
- 📊 Métricas da equipe de IAs (tempo por função, retrabalho, custo equivalente).
- 🎨 Melhorias de UX na sala "Ao vivo" e no montador de equipe.

Veja o roadmap em [`docs/MELHORIAS.md`](docs/MELHORIAS.md).

## Adicionando uma nova IA (adaptador)

Um guia passo a passo está em [`docs/contributing/novo-agente.md`](docs/contributing/novo-agente.md). Em resumo:

1. Crie `packages/agent-<nome>` estendendo `BaseCliAdapter` (`findBinary`, `helpArgs`, `computeCapabilities`, `getAuthenticationStatus`, `buildHeadless`) e um `StreamParser` para a saída JSON da ferramenta.
2. Adicione o id em `AGENT_TYPES`/`AGENT_LABELS` (`packages/contracts/src/enums.ts`) e sugestões em `MODEL_SUGGESTIONS` (`team.ts`).
3. Registre no `AgentRegistry` (`apps/desktop/src/core/agents.ts`) e no mapa de terminais (`terminal.ts`).
4. Ajuste avatar/cores (`apps/web/src/components/status.tsx`) e instruções de instalação (`apps/web/src/app/(app)/agents/page.tsx`).
5. Escreva testes do parser com saída real e descreva no PR **como** a ferramenta impõe somente leitura e escrita.

## Dúvidas

Abra uma [discussão](https://github.com/maykontardoche/ai-dev-center/discussions) ou uma issue com a etiqueta `question`. Ao participar, você concorda com o nosso [Código de Conduta](CODE_OF_CONDUCT.md).
