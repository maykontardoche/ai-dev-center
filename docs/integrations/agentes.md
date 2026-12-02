# Integrações de agentes

Todas as flags abaixo foram conferidas contra as CLIs instaladas (Claude Code 2.1.333, Codex CLI 0.172.0). As capacidades são **sondadas em tempo de execução** a partir do `--help`, então versões que não suportem uma flag aparecem como "não suportado" em vez de falhar.

| | Claude Code | OpenAI Codex | Cursor |
|---|---|---|---|
| Detecção | `claude --version` (PATH, `~/.local/bin`) | `codex --version` | `cursor-agent --version` + Cursor Desktop separado |
| Autenticação | `claude auth status --json` (só `loggedIn`, `authMethod`, `apiProvider`) | `codex login status` (distingue ChatGPT × API key) | `cursor-agent status` |
| Execução | `claude -p --output-format stream-json --verbose`, prompt via **stdin** | `codex exec --json --sandbox … --cd … -`, prompt via **stdin** | `cursor-agent -p --output-format stream-json [--force]` |
| Somente leitura | `--permission-mode plan` | `--sandbox read-only` | **não garantido** → só recebe tarefas de escrita |
| Escrita | `--permission-mode acceptEdits` + `--allowedTools` de testes (Bash **e** PowerShell) | `--sandbox workspace-write` | `--force` |
| Saída estruturada | `--json-schema` | `--output-schema <arquivo>` | — (extração de JSON do texto) |
| Políticas | `--append-system-prompt` | preâmbulo no prompt | preâmbulo no prompt |

## Lições do teste real no Windows

- Shims `.cmd` truncam argumentos multilinha → prompts vão por stdin; textos de política são achatados em uma linha.
- O Claude Code no Windows executa comandos pela ferramenta **PowerShell**; liberar apenas `Bash(npm test:*)` impedia a execução de testes.
- Codex em `workspace-write` não tem rede por padrão: instalação de dependências deve ser feita antes (o worktree reaproveita `node_modules` por junction).

## Adicionar um novo agente

1. Criar `packages/agent-<nome>` estendendo `BaseCliAdapter` (implemente `findBinary`, `helpArgs`, `computeCapabilities`, `getAuthenticationStatus`, `buildHeadless` e um `StreamParser`).
2. Incluir o tipo em `AGENT_TYPES` (`packages/contracts/src/enums.ts`) e registrá-lo em `apps/desktop/src/core/agents.ts`.
3. Escrever testes do parser com amostras reais da saída.
