# Melhorias sugeridas

## Já incorporadas além da especificação

1. **Entidade Missão** agrupando tarefas em um DAG, com relatório consolidado — a spec tinha só `Task`.
2. **Planejamento pelo agente local do próprio usuário** (saída JSON validada), com fallback heurístico: o servidor nunca precisa de chave de IA própria.
3. **Capacidades sondadas no `--help` real** da ferramenta, em vez de tabelas fixas — atualizações das CLIs não quebram a plataforma.
4. **Revisão cruzada** por um segundo agente (ex.: Claude implementa, Codex revisa).
5. **Pareamento estilo device code (RFC 8628)** + rotação automática de token.
6. **Projetos cadastrados pelo seletor de pastas local**, disparado do painel — o servidor nunca envia caminhos.
7. **Worktree por missão reaproveitando `node_modules`** por junction (testes rodam sem reinstalar).
8. **CLI headless `adc-agent`** com o mesmo núcleo do Electron (CI, Linux, suporte).
9. **Confirmação local de operações críticas** como defesa em profundidade, mesmo com aprovação no painel.

## Próximos passos recomendados (ordem de valor)

1. **Integração com PR**: ao final da missão, oferecer "Criar Pull Request" (GitHub/Azure DevOps) com o relatório do NEXUS como descrição — sempre com aprovação.
2. **Diff visual no painel** sob demanda: o Desktop envia o diff de um arquivo só quando o usuário clica (mantém privacidade por padrão).
3. **Hooks do Claude Code e approvals do Codex roteados para o painel**: aprovar comandos individuais em tempo real, em vez de só por etapa.
4. **Catálogo de missões** (templates por time: "atualizar dependências", "cobrir módulo com testes", "migrar endpoint") com parâmetros.
5. **Métricas de custo e ROI** por time/projeto (custo já é coletado do Claude; adicionar uso de tokens do Codex).
6. **Escala horizontal**: worker BullMQ separado, `@socket.io/redis-adapter`, presença em Redis, locks distribuídos por missão.
7. **OpenTelemetry** (traces de missão de ponta a ponta) e alertas (fila parada, taxa de falha alta).
8. **Testes E2E com Playwright** do painel e testes de integração da API com Testcontainers (Postgres/Redis).
9. **Suporte a macOS/Linux** no instalador (o núcleo já é multiplataforma; falta empacotamento e Keychain/libsecret).
10. **Execução em sandbox opcional** (Windows Sandbox / devcontainer) para projetos marcados como sensíveis.
11. **Base de conhecimento por projeto** (`NEXUS.md` com convenções do time), injetada como contexto confiável nas tarefas.
12. **Aprovação por segundo humano** (quatro olhos) para operações críticas em projetos sensíveis.

## Pontos de atenção para a apresentação na empresa

- Validar com Jurídico/Compras os termos de uso corporativo de Anthropic, OpenAI e Cursor (contas individuais × planos Team/Enterprise).
- Definir com Segurança da Informação a retenção de logs e quem acessa a auditoria.
- Piloto com 3–5 desenvolvedores, modo **Supervisionado**, em projetos não sensíveis; medir tempo economizado e taxa de aprovação das revisões.
