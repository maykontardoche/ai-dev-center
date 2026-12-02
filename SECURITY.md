# Política de Segurança

O AI Dev Center coordena ferramentas de IA que executam código no computador das pessoas — segurança é prioridade máxima.

## Como relatar uma vulnerabilidade

**Não abra uma issue pública.** Use o relato privado do GitHub:
[Security → Report a vulnerability](https://github.com/maykontardoche/ai-dev-center/security/advisories/new)
ou envie um e-mail para **maykonpablotardoche@gmail.com** com:

- descrição do problema e impacto;
- passos para reproduzir (ou prova de conceito mínima);
- versão/commit afetado.

Responderemos em até **5 dias úteis** e manteremos você informado até a correção. Divulgação coordenada: pedimos que aguarde a correção antes de publicar detalhes. Créditos serão dados a quem relatar, se desejar.

## Escopo de interesse

- Execução de comandos ou acesso a arquivos fora das pastas autorizadas (path traversal, symlinks, junctions, UNC).
- Servidor conseguindo enviar caminhos/comandos arbitrários ao Desktop Agent.
- Vazamento de credenciais, tokens ou conteúdo de arquivos para o servidor, logs ou eventos.
- Burla de aprovações humanas, RBAC, pareamento ou revogação de dispositivos.
- Prompt injection que leve um agente a agir fora da missão.
- Uma pessoa conseguindo usar o dispositivo/IA de outra.

Veja o modelo de ameaças em [`docs/security/modelo-de-ameacas.md`](docs/security/modelo-de-ameacas.md).

## Versões suportadas

O projeto está em fase inicial (0.x): correções de segurança são feitas na branch `main`.
