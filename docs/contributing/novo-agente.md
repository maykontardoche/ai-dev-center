# Guia: adicionando uma nova IA ao AI Dev Center

Este guia mostra como integrar uma nova ferramenta de IA (ex.: Aider, OpenCode, Qwen Code) como membro de equipe do NEXUS. Use os adaptadores existentes como referência — o do **GitHub Copilot** (`packages/agent-copilot`) é um bom ponto de partida.

## Requisitos da ferramenta

Só aceitamos integrações pela **CLI oficial** que ofereçam:

| Requisito | Por quê |
|---|---|
| Execução não interativa (ex.: `-p`, `exec`) | O Desktop Agent roda tarefas sem terminal |
| Saída estruturada em streaming (JSON/JSONL) | Transmitir ao vivo e detectar fim/erro com segurança |
| Modo **somente leitura imposto pela ferramenta** (opcional, mas necessário para orquestrar/revisar) | O orquestrador e revisores nunca podem editar arquivos |
| Escrita controlada sem desligar proteções | Nada de `--yolo` / `bypassPermissions` |
| Seleção de modelo (`--model`) — opcional | Permite escolher o modelo por membro da equipe |

## Passo a passo

### 1. Pacote do adaptador

```
packages/agent-<nome>/
  package.json      # copie de packages/agent-copilot e troque o nome
  tsconfig.json
  src/index.ts      # Adapter + StreamParser
  src/parser.test.ts
```

Estenda `BaseCliAdapter` (`packages/agent-core/src/base-adapter.ts`):

- `findBinary()` — localize o executável com `which('<bin>', [pastas extras])`.
- `helpArgs()` — argumentos para ler a ajuda (normalmente `['--help']`).
- `computeCapabilities(probe)` — declare capacidades **a partir do texto real do `--help`** (`this.helpHas(probe, '--flag')`). Nunca presuma.
- `getAuthenticationStatus()` — detecte login sem ler/expor tokens (comando `status` oficial, variáveis de ambiente, presença de arquivos de credencial).
- `buildHeadless(binary, opts, emit)` — monte os argumentos:
  - `opts.permission === 'read-only'` → modo somente leitura da ferramenta;
  - `opts.permission === 'workspace-write'` → escrita + só os comandos de teste necessários;
  - `opts.model` → `--model` quando suportado;
  - prefira enviar o prompt por **stdin**; se for argumento em shims `.cmd`, troque quebras de linha por espaços.

O `StreamParser` converte cada linha de saída em `AgentEvent` (`status`, `message`, `thinking`, `tool`, `command`, `result`, `error`). **Nunca retransmita o conteúdo de arquivos** lido pela ferramenta — apenas resumos (nome da ferramenta + caminho/comando).

### 2. Contratos

Em `packages/contracts/src/enums.ts`:

```ts
export const AGENT_TYPES = ['claude-code', 'codex', 'copilot', 'gemini', 'cursor', '<nome>'] as const;
export const AGENT_LABELS = { ..., '<nome>': 'Nome Bonito' };
```

Em `packages/contracts/src/team.ts`, adicione sugestões em `MODEL_SUGGESTIONS`. Inclua o perfil de terminal em `ShellProfileSchema`/`SHELL_PROFILE_LABELS`.

> Políticas já salvas liberam automaticamente agentes novos (`withNewAgents`) até um administrador decidir.

### 3. Desktop Agent

- `apps/desktop/package.json`: dependência `"@adc/agent-<nome>": "workspace:*"`.
- `apps/desktop/src/core/agents.ts`: registre `new <Nome>Adapter()`.
- `apps/desktop/src/core/terminal.ts`: binário da sessão interativa.
- `apps/desktop/renderer/app.js`: rótulo e letra do avatar.

### 4. API e painel

- `apps/api/src/modules/sessions/sessions.service.ts`: `AGENT_PROFILES`.
- `apps/web/src/components/status.tsx`: cor e letra do avatar.
- `apps/web/src/app/(app)/agents/page.tsx`: links de documentação, instalação e login.

### 5. Testes

Capture uma execução real curta (`<bin> ... --output-format json` em uma pasta de teste), **remova dados pessoais** e use as linhas como fixture:

```ts
const LINES = ['{"type":"start",...}', '{"type":"message",...}', '{"type":"result",...}'];
```

Teste no mínimo: eventos normalizados, resposta final, detecção de erro e que conteúdo de arquivos não vaza.

### 6. Pull Request

Descreva no PR:

- versão testada da ferramenta e sistema operacional;
- **como** a ferramenta impõe somente leitura e escrita controlada (com link para a documentação);
- saída de `pnpm typecheck && pnpm test`.
