## O que este PR faz

<!-- Resumo da mudança e motivação. Relacione a issue: "Closes #123" -->

## Como foi testado

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] Testado manualmente (descreva):

## Checklist de segurança

- [ ] Nenhuma credencial/token sai do computador do usuário nem aparece em logs/eventos
- [ ] O servidor continua sem enviar caminhos ou comandos de shell ao Desktop Agent
- [ ] Nenhuma flag que desliga proteções das ferramentas (`--yolo`, `bypassPermissions`, `danger-full-access`...)
- [ ] Entradas externas validadas com zod
- [ ] Não se aplica

## Capturas de tela (se mudou a interface)
