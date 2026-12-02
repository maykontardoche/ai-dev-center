# AI Dev Center --- Especificação Completa do MVP

**Versão:** 1.0\
**Status:** Especificação inicial para desenvolvimento\
**Tipo de produto:** Plataforma interna corporativa para gerenciamento
de agentes de desenvolvimento executados localmente\
**Nome do orquestrador:** NEXUS\
**Idioma inicial:** Português (Brasil)

------------------------------------------------------------------------

## 1. Visão geral

O **AI Dev Center** será uma plataforma interna para que os
colaboradores da empresa utilizem e acompanhem ferramentas de
desenvolvimento assistido por inteligência artificial em seus próprios
computadores.

A plataforma terá três componentes principais:

1.  **AI Dev Center Web:** painel central para autenticação, projetos,
    dispositivos, tarefas, sessões, histórico e administração.
2.  **AI Dev Center Desktop Agent:** aplicativo instalado no computador
    de cada colaborador. Ele detecta e executa localmente as ferramentas
    de IA, gerencia terminais e comunica o estado ao painel.
3.  **NEXUS Orchestrator:** serviço central que interpreta solicitações,
    planeja tarefas, encaminha trabalhos aos agentes locais autorizados
    e consolida resultados.

### Princípio fundamental

**Os agentes de IA executam na máquina do próprio colaborador.**

O servidor central não hospeda os projetos nem executa os CLIs dos
usuários. Ele coordena o trabalho e recebe somente os eventos e
resultados necessários.

Cada colaborador mantém:

-   Seu próprio usuário corporativo.
-   Seu próprio computador e ambiente de desenvolvimento.
-   Seus próprios projetos e arquivos locais.
-   Suas próprias credenciais e sessões de autenticação das ferramentas.
-   Seu próprio histórico e configurações.
-   Suas próprias permissões e aprovações.

Não haverá compartilhamento de credenciais de IA entre colaboradores.

------------------------------------------------------------------------

## 2. Regra de seleção dos agentes

As ferramentas **Claude Code, OpenAI Codex e Cursor são opcionais
individualmente**, mas o colaborador precisa ter **pelo menos um agente
compatível e configurado** para utilizar os recursos de execução de IA
da plataforma.

Exemplos válidos:

-   Somente Claude Code.
-   Somente Codex.
-   Somente Cursor, desde que a operação solicitada seja suportada pela
    integração disponível.
-   Claude Code e Codex.
-   Claude Code, Codex e Cursor.

Exemplo inválido:

-   Nenhum agente instalado ou conectado.

A plataforma não deve obrigar o colaborador a instalar ou autenticar
todas as ferramentas.

### Regras de interface

-   Mostrar quais agentes estão instalados, disponíveis, autenticados ou
    indisponíveis.
-   Permitir selecionar um agente preferencial.
-   Permitir escolher outro agente por tarefa.
-   Permitir que o NEXUS selecione automaticamente entre os agentes
    disponíveis, somente quando o usuário habilitar essa opção.
-   Nunca enviar uma tarefa para um agente que não esteja configurado e
    autorizado.
-   Se nenhum agente compatível estiver disponível, explicar o que falta
    e não iniciar a execução.
-   Não presumir que Cursor Desktop, Cursor CLI e recursos headless
    sejam equivalentes. O adaptador deve declarar exatamente quais
    operações suporta.

### Agente padrão

No primeiro acesso, o usuário configura pelo menos um agente e pode
defini-lo como padrão. A escolha poderá ser alterada a qualquer momento.

------------------------------------------------------------------------

## 3. Objetivos do MVP

O MVP deve permitir que a equipe:

1.  Entre na plataforma com identidade individual.
2.  Vincule seu computador ao próprio usuário.
3.  Instale e conecte o Desktop Agent.
4.  Detecte as ferramentas de IA instaladas localmente.
5.  Utilize pelo menos um agente compatível.
6.  Cadastre e selecione projetos locais.
7.  Abra terminais locais pelo painel.
8.  Inicie, acompanhe e interrompa execuções.
9.  Envie tarefas ao NEXUS.
10. Acompanhe plano, status, logs e resultados.
11. Aprove operações críticas.
12. Consulte o histórico individual.
13. Permita que administradores monitorem a saúde da plataforma sem
    obter acesso automático aos arquivos e credenciais privados dos
    usuários.

### Fora do escopo inicial

-   Hospedar os agentes em servidores centrais.
-   Compartilhar uma conta de Claude, OpenAI ou Cursor entre usuários.
-   Cobrar clientes externos ou operar como SaaS público.
-   Permitir execução irrestrita de comandos remotos.
-   Substituir os editores locais dos colaboradores.
-   Prometer compatibilidade com funções que as CLIs ou APIs oficiais
    não disponibilizem.
-   Executar tarefas quando o computador do usuário estiver desligado ou
    desconectado.

------------------------------------------------------------------------

## 4. Arquitetura geral

``` text
                         ┌──────────────────────────┐
                         │      AI DEV CENTER       │
                         │       Web / Next.js      │
                         └────────────┬─────────────┘
                                      │ HTTPS / WSS
                         ┌────────────▼─────────────┐
                         │       BACKEND API        │
                         │        NestJS            │
                         │ Auth / Users / Projects  │
                         │ Devices / Tasks / Audit  │
                         └───────┬─────────┬────────┘
                                 │         │
                       ┌─────────▼───┐ ┌───▼────────────┐
                       │   NEXUS     │ │ PostgreSQL     │
                       │ Orchestrator│ │ Redis / BullMQ │
                       └──────┬──────┘ └────────────────┘
                              │
                      WebSocket seguro
                              │
              ┌───────────────▼────────────────┐
              │     DESKTOP AGENT — USUÁRIO A  │
              │          Windows 10/11         │
              │                                │
              │  ┌────────────┐ ┌────────────┐ │
              │  │ Claude Code│ │ Codex CLI  │ │
              │  └────────────┘ └────────────┘ │
              │  ┌────────────┐ ┌────────────┐ │
              │  │ Cursor CLI │ │ Terminal   │ │
              │  └────────────┘ └────────────┘ │
              │                                │
              │  Projetos e credenciais locais │
              └────────────────────────────────┘

              ┌────────────────────────────────┐
              │     DESKTOP AGENT — USUÁRIO B  │
              │     Computador independente    │
              │  Ferramentas e credenciais B   │
              └────────────────────────────────┘
```

### Regras arquiteturais

-   O backend central coordena; não executa comandos nos computadores.
-   O Desktop Agent inicia os processos localmente.
-   A conexão deve ser iniciada pelo Desktop Agent em direção ao
    servidor, evitando portas de entrada abertas no computador do
    usuário.
-   Cada dispositivo deve possuir identidade própria, vinculada a um
    usuário.
-   Toda tarefa deve respeitar a identidade, as permissões e o escopo do
    usuário que a solicitou.
-   O NEXUS não pode aumentar privilégios nem contornar políticas
    locais.
-   O painel web não deve receber tokens de autenticação dos CLIs.

------------------------------------------------------------------------

## 5. Componentes do produto

### 5.1 AI Dev Center Web

Interface central com:

-   Login corporativo.
-   Dashboard pessoal.
-   Lista de dispositivos.
-   Estado de conexão do Desktop Agent.
-   Lista de ferramentas detectadas.
-   Gerenciamento de projetos.
-   Sessões de terminal.
-   Gerenciamento de tarefas.
-   Interface do NEXUS.
-   Histórico de execuções.
-   Notificações.
-   Configurações pessoais.
-   Painel administrativo.

### 5.2 AI Dev Center Desktop Agent

Aplicativo local, inicialmente para Windows 10/11.

Responsabilidades:

-   Autenticar e parear o dispositivo.
-   Manter conexão segura com o backend.
-   Detectar ferramentas instaladas.
-   Detectar versões e capacidades dos agentes.
-   Verificar o estado de autenticação sem extrair ou transmitir
    segredos.
-   Listar diretórios de projeto autorizados pelo usuário.
-   Iniciar processos locais com argumentos controlados.
-   Gerenciar sessões e processos filhos.
-   Capturar saída e estado dos processos.
-   Transmitir eventos ao painel.
-   Receber tarefas autorizadas.
-   Aplicar políticas de execução e aprovação.
-   Encerrar tarefas e revogar sessões.
-   Atualizar o próprio aplicativo de maneira assinada e segura.

O Desktop Agent não deve funcionar como um shell remoto irrestrito.

### 5.3 NEXUS Orchestrator

Responsável por:

-   Interpretar solicitações.
-   Identificar o projeto e o contexto.
-   Verificar se existe agente compatível.
-   Criar plano de execução.
-   Dividir o trabalho em tarefas.
-   Definir dependências.
-   Escolher agentes autorizados.
-   Distribuir tarefas ao Desktop Agent correto.
-   Acompanhar progresso.
-   Tratar falhas e tentativas.
-   Consolidar resultados.
-   Solicitar revisão.
-   Solicitar aprovação humana em operações críticas.
-   Produzir relatório final.

O NEXUS deve atuar dentro das permissões do usuário solicitante. Ele não
terá acesso implícito a todos os computadores ou projetos da empresa.

------------------------------------------------------------------------

## 6. Integrações de agentes

Implementar uma arquitetura de adaptadores, com contrato comum e
capacidades declaradas.

### 6.1 Claude Code

-   Detectar instalação do Claude Code CLI.
-   Consultar versão.
-   Permitir autenticação oficial realizada pelo usuário.
-   Iniciar sessão interativa local.
-   Suportar execução automatizada somente pelas interfaces oficialmente
    documentadas e autorizadas.
-   Preservar a autenticação local.
-   Não copiar credenciais para o backend.
-   Respeitar limites, termos e condições do plano ou método de
    autenticação utilizado.

Documentação: https://code.claude.com/docs

Agent SDK: https://platform.claude.com/docs/en/agent-sdk/overview

### 6.2 OpenAI Codex

-   Detectar Codex CLI.
-   Consultar versão.
-   Permitir login oficial individual.
-   Iniciar sessão local.
-   Utilizar os modos interativos ou não interativos oficialmente
    suportados.
-   Preservar a autenticação local.
-   Não copiar credenciais para o backend.
-   Distinguir autenticação por conta ChatGPT de autenticação por API,
    incluindo eventuais diferenças de cobrança e limites.

Repositório: https://github.com/openai/codex

Documentação: https://developers.openai.com/codex/cli

### 6.3 Cursor

-   Detectar o Cursor instalado.
-   Detectar separadamente a disponibilidade do Cursor CLI.
-   Identificar versão e capacidades.
-   Utilizar somente os fluxos de automação oficialmente suportados.
-   Não presumir que toda funcionalidade do editor gráfico esteja
    disponível via CLI.
-   Preservar autenticação e configurações locais.
-   Informar claramente recursos indisponíveis.

Documentação: https://cursor.com/docs/cli

### 6.4 Contrato dos adaptadores

Cada adaptador deve implementar, conforme as capacidades reais da
ferramenta:

``` ts
interface AgentAdapter {
  id: string;
  displayName: string;

  detectInstallation(): Promise<AgentInstallation>;
  getCapabilities(): Promise<AgentCapabilities>;
  getVersion(): Promise<string | null>;
  getAuthenticationStatus(): Promise<AuthStatus>;

  startSession(options: StartSessionOptions): Promise<AgentSession>;
  getSessionStatus(sessionId: string): Promise<AgentSessionStatus>;
  stopSession(sessionId: string): Promise<void>;
}
```

O contrato é ilustrativo e deverá ser refinado durante a implementação.
Métodos não suportados por uma ferramenta devem ser explicitamente
marcados como indisponíveis, não simulados.

### 6.5 Estado dos agentes

Estados possíveis:

-   Não instalado.
-   Instalado.
-   Versão desatualizada.
-   Autenticação pendente.
-   Autenticado.
-   Disponível.
-   Executando.
-   Ocupado.
-   Erro.
-   Desconectado.

O usuário precisa ter pelo menos um agente em estado utilizável para
executar tarefas de IA.

------------------------------------------------------------------------

## 7. Desktop Agent: requisitos detalhados

### Plataforma inicial

-   Windows 10 e Windows 11.
-   Node.js e TypeScript.
-   Electron para aplicação desktop.
-   Processo principal separado da interface.
-   Atualizações assinadas.
-   Instalador corporativo.

A arquitetura deverá permitir suporte futuro a macOS e Linux.

### Recursos

1.  Login e pareamento.
2.  Status online/offline.
3.  Detecção de ferramentas.
4.  Configuração do agente padrão.
5.  Cadastro de diretórios autorizados.
6.  Gerenciamento de processos.
7.  Terminal integrado.
8.  Sessões persistentes enquanto o aplicativo e o computador estiverem
    ativos.
9.  Recuperação de conexão.
10. Recebimento de tarefas.
11. Aprovação de operações.
12. Logs locais com redação de segredos.
13. Atualização segura.
14. Botão para pausar ou desconectar o agente.
15. Botão de emergência para encerrar tarefas remotas.

### Segurança local

-   Não executar como administrador por padrão.
-   Não aceitar caminhos arbitrários enviados pelo servidor.
-   Não aceitar comandos shell livres sem política e aprovação.
-   Utilizar lista de projetos autorizados.
-   Validar caminhos para impedir path traversal.
-   Não permitir que uma tarefa escape do diretório autorizado sem
    aprovação.
-   Não transmitir arquivos completos ao servidor por padrão.
-   Não registrar tokens, senhas ou variáveis secretas.
-   Validar assinatura e origem das atualizações.
-   Restringir comunicação aos endpoints corporativos.
-   Proteger armazenamento local conforme recursos do sistema
    operacional.

### Terminal

Usar `node-pty` e `xterm.js` para oferecer uma experiência de terminal
real.

Repositórios:

-   https://github.com/microsoft/node-pty
-   https://github.com/xtermjs/xterm.js

O terminal deve estar associado ao usuário, dispositivo, projeto e
sessão. O servidor não deve poder abrir um terminal arbitrário fora das
políticas locais.

------------------------------------------------------------------------

## 8. NEXUS --- especificação do orquestrador

### Fluxo principal

1.  Usuário descreve uma missão.
2.  NEXUS valida usuário, dispositivo e projeto.
3.  Recupera contexto permitido do projeto.
4.  Verifica agentes disponíveis.
5.  Cria plano estruturado.
6.  Mostra o plano ao usuário.
7.  Usuário aprova ou edita o plano, conforme configuração.
8.  NEXUS cria tarefas.
9.  Encaminha cada tarefa ao Desktop Agent.
10. Desktop Agent valida novamente as permissões.
11. Agente local executa.
12. Desktop Agent envia eventos de progresso.
13. NEXUS avalia resultados.
14. Quando necessário, encaminha revisão a outro agente disponível.
15. NEXUS consolida resultados.
16. Solicita aprovação para alterações ou operações sensíveis.
17. Apresenta relatório final.

### Modos de operação

**Modo supervisionado** - O NEXUS planeja e pede aprovação antes das
etapas configuradas. - Recomendado inicialmente para novos usuários e
projetos sensíveis.

**Modo híbrido** - Executa etapas de baixo risco automaticamente. - Pede
aprovação para alterações críticas, comandos perigosos e operações
externas. - Modo recomendado como padrão do MVP.

**Modo autônomo** - Executa o plano dentro de limites previamente
autorizados. - Não elimina políticas de segurança nem aprova operações
proibidas. - Deve ser habilitado explicitamente pelo usuário.

### Distribuição de tarefas

O NEXUS deve considerar:

-   Agentes instalados.
-   Agentes autenticados.
-   Capacidades do adaptador.
-   Preferência do usuário.
-   Disponibilidade do dispositivo.
-   Projeto selecionado.
-   Limites de execução.
-   Políticas de segurança.

Não deve selecionar um agente indisponível ou presumir que todos os
agentes suportam as mesmas operações.

### Paralelismo

Permitir execução paralela apenas quando as tarefas forem independentes.

Para tarefas que alterem código:

-   Utilizar branches ou Git Worktrees separados.
-   Evitar escrita concorrente no mesmo diretório.
-   Consolidar alterações por meio de revisão.
-   Detectar conflitos antes de integrar.
-   Não fazer merge ou push sem a autorização configurada.

### Recuperação

-   Persistir estado das tarefas no backend.
-   Utilizar identificadores idempotentes.
-   Implementar heartbeat do Desktop Agent.
-   Detectar desconexão e processos encerrados.
-   Permitir retomar quando a ferramenta suportar.
-   Não declarar uma tarefa concluída sem confirmação.
-   Registrar falhas e tentativas.
-   Aplicar limites de repetição para evitar loops.

------------------------------------------------------------------------

## 9. Segurança corporativa

Segurança é requisito de arquitetura, não funcionalidade adicionada no
final.

### Identidade e autenticação

-   Preferência por Microsoft Entra ID se a empresa utilizar Microsoft
    365.
-   Alternativa: Google Workspace ou provedor OIDC corporativo.
-   MFA conforme política da empresa.
-   Sessões com expiração.
-   Revogação de sessões.
-   Pareamento de dispositivos.
-   Desativação imediata de usuários desligados ou bloqueados.

### Autorização

Papéis iniciais:

-   **Administrador:** configura a plataforma e gerencia usuários e
    dispositivos.
-   **Desenvolvedor:** gerencia seus próprios projetos, agentes e
    tarefas.
-   **Auditor:** consulta registros autorizados, sem executar processos.

Aplicar autorização no backend e no Desktop Agent. Ocultar botões na
interface não é controle de segurança suficiente.

### Credenciais de IA

-   Permanecem no computador do colaborador.
-   São gerenciadas pelos mecanismos oficiais de cada ferramenta.
-   Nunca são enviadas ao NEXUS ou ao banco central.
-   Nunca são compartilhadas entre usuários.
-   Nunca aparecem em logs.
-   O backend recebe apenas estado mínimo, como autenticado/não
    autenticado, quando tecnicamente possível.

### Comunicação

-   HTTPS e WebSocket seguro.
-   TLS atualizado.
-   Identidade por dispositivo.
-   Tokens de dispositivo com escopo limitado e rotação.
-   Revogação de dispositivo.
-   Heartbeat e expiração de conexão.
-   Validação de origem e autorização de cada mensagem.
-   Não abrir portas de entrada nos computadores dos colaboradores.

### Execução segura

-   Aprovação para comandos destrutivos.
-   Aprovação para deploy, push, merge e operações externas.
-   Limites de duração e recursos.
-   Lista de diretórios autorizados.
-   Proteção contra path traversal.
-   Validação de argumentos.
-   Proteção contra prompt injection em arquivos, issues e conteúdo
    externo.
-   Separação entre instruções confiáveis e conteúdo do repositório.
-   Nenhuma instrução encontrada em código ou documentação pode alterar
    políticas de segurança.

### Privacidade

-   Não coletar conteúdo de projetos por padrão.
-   Não enviar arquivos inteiros para analytics.
-   Coletar somente metadados necessários para operação e auditoria.
-   Informar claramente quais logs são armazenados.
-   Definir retenção e acesso aos logs com a empresa.
-   Administradores não recebem acesso automático ao conteúdo privado
    dos projetos ou credenciais.

### Auditoria

Registrar:

-   Login e logout.
-   Pareamento e revogação de dispositivos.
-   Início e término de tarefas.
-   Agente utilizado.
-   Projeto associado.
-   Aprovações e recusas.
-   Alterações administrativas.
-   Falhas de autenticação.
-   Eventos de segurança.

Nunca registrar segredos, tokens ou senhas.

------------------------------------------------------------------------

## 10. Módulos funcionais do painel Web

### Dashboard

-   Agentes disponíveis.
-   Dispositivo conectado.
-   Projetos recentes.
-   Tarefas em andamento.
-   Sessões abertas.
-   Histórico recente.
-   Alertas e notificações.

### Dispositivos

-   Nome do computador.
-   Sistema operacional.
-   Versão do Desktop Agent.
-   Último contato.
-   Estado online/offline.
-   Agentes detectados.
-   Revogar dispositivo.

### Projetos

-   Nome e caminho local.
-   Repositório Git remoto, se configurado.
-   Branch atual.
-   Agentes permitidos.
-   Histórico de tarefas.
-   Configurações do projeto.

O caminho local é uma referência do computador do usuário, não um
caminho acessível pelo servidor.

### Agentes

-   Nome e versão.
-   Estado de instalação.
-   Estado de autenticação.
-   Capacidades.
-   Preferência padrão.
-   Sessões ativas.
-   Histórico de execuções.

### Tarefas

Estados:

-   Backlog.
-   Planejada.
-   Aguardando aprovação.
-   Na fila.
-   Em execução.
-   Em revisão.
-   Testando.
-   Concluída.
-   Falhou.
-   Cancelada.

Cada tarefa terá descrição, projeto, agente, responsável, datas,
eventos, resultado e aprovações.

### Terminal

-   Abrir sessão local.
-   Selecionar projeto.
-   Selecionar perfil de shell.
-   Acompanhar saída.
-   Redimensionar terminal.
-   Encerrar sessão.
-   Reconectar à sessão enquanto o processo local existir.

### Administração

-   Usuários.
-   Dispositivos.
-   Políticas.
-   Saúde dos serviços.
-   Filas e tarefas.
-   Auditoria.
-   Configurações corporativas.

O administrador não deve visualizar credenciais privadas ou conteúdo de
projetos sem uma autorização específica e auditável.

------------------------------------------------------------------------

## 11. Stack tecnológica recomendada

  Camada            Tecnologia
  ----------------- ---------------------------------
  Web               Next.js + TypeScript
  UI                Tailwind CSS + shadcn/ui
  Backend           NestJS
  Desktop           Electron + Node.js + TypeScript
  Terminal          node-pty + xterm.js
  Comunicação       WebSocket seguro
  Banco             PostgreSQL
  ORM               Prisma
  Filas             Redis + BullMQ
  Autenticação      Microsoft Entra ID / OIDC
  Logs e métricas   OpenTelemetry
  Testes            Vitest/Jest + Playwright
  Monorepo          pnpm workspaces + Turborepo

### Diretrizes

-   TypeScript em frontend, backend e Desktop Agent.
-   APIs versionadas.
-   Validação de entrada com schemas.
-   Contratos compartilhados entre frontend, backend e agente local.
-   Migrações versionadas do banco.
-   Testes unitários, integração e ponta a ponta.
-   Lint, formatação e verificação de tipos no CI.

------------------------------------------------------------------------

## 12. Estrutura sugerida do monorepo

``` text
ai-dev-center/
│
├── apps/
│   ├── web/                    # Painel Next.js
│   ├── api/                    # API NestJS
│   ├── desktop/                # Electron Desktop Agent
│   ├── orchestrator/           # NEXUS
│   └── worker/                 # Filas e tarefas centrais
│
├── packages/
│   ├── contracts/              # Schemas e tipos compartilhados
│   ├── auth/                   # Integração de identidade
│   ├── database/               # Prisma e acesso a dados
│   ├── agent-core/             # Contrato comum de agentes
│   ├── agent-claude/           # Adaptador Claude Code
│   ├── agent-codex/            # Adaptador Codex
│   ├── agent-cursor/           # Adaptador Cursor
│   ├── terminal/               # Integração terminal
│   ├── security/               # Políticas e validações
│   └── shared/                 # Utilitários
│
├── infrastructure/
│   ├── docker/
│   ├── postgres/
│   ├── redis/
│   └── monitoring/
│
├── docs/
│   ├── architecture/
│   ├── security/
│   ├── integrations/
│   ├── api/
│   └── deployment/
│
├── scripts/
├── .github/
│   └── workflows/
├── package.json
├── pnpm-workspace.yaml
├── turbo.json
└── README.md
```

A estrutura poderá ser ajustada durante a implementação, mas os limites
entre Web, API, Desktop Agent e Orchestrator devem ser preservados.

------------------------------------------------------------------------

## 13. Modelo de dados inicial

Entidades principais:

### User

-   id
-   externalIdentityId
-   name
-   email
-   role
-   status
-   createdAt
-   updatedAt

### Device

-   id
-   userId
-   name
-   operatingSystem
-   desktopAgentVersion
-   publicKey ou identificador seguro
-   status
-   lastSeenAt
-   revokedAt

### AgentInstallation

-   id
-   deviceId
-   agentType
-   version
-   installationStatus
-   authenticationStatus
-   capabilities
-   detectedAt

### Project

-   id
-   userId
-   deviceId
-   name
-   localPath
-   repositoryUrl
-   defaultBranch
-   settings
-   createdAt

### Task

-   id
-   userId
-   projectId
-   deviceId
-   title
-   description
-   status
-   selectedAgent
-   executionMode
-   createdAt
-   startedAt
-   completedAt

### AgentSession

-   id
-   userId
-   deviceId
-   projectId
-   agentType
-   processId
-   status
-   startedAt
-   endedAt

### TaskEvent

-   id
-   taskId
-   eventType
-   message
-   metadata
-   createdAt

### Approval

-   id
-   taskId
-   requestedBy
-   approvedBy
-   action
-   status
-   createdAt
-   decidedAt

### AuditLog

-   id
-   actorId
-   deviceId
-   action
-   resourceType
-   resourceId
-   metadataRedacted
-   createdAt

Não armazenar tokens ou segredos nas tabelas acima.

------------------------------------------------------------------------

## 14. APIs e comunicação

Rotas iniciais sugeridas:

``` text
POST   /api/v1/auth/session
GET    /api/v1/users/me

GET    /api/v1/devices
POST   /api/v1/devices/pair
DELETE /api/v1/devices/:id

GET    /api/v1/agents
POST   /api/v1/agents/detect
GET    /api/v1/agents/:id/capabilities

GET    /api/v1/projects
POST   /api/v1/projects
PATCH  /api/v1/projects/:id
DELETE /api/v1/projects/:id

GET    /api/v1/tasks
POST   /api/v1/tasks
GET    /api/v1/tasks/:id
POST   /api/v1/tasks/:id/cancel
POST   /api/v1/tasks/:id/approve
POST   /api/v1/tasks/:id/reject

GET    /api/v1/sessions
POST   /api/v1/sessions
POST   /api/v1/sessions/:id/stop

GET    /api/v1/audit
```

Os endpoints são uma proposta inicial, não uma implementação fechada.

A comunicação em tempo real deve utilizar eventos autenticados,
autorizados e versionados, por exemplo:

-   `device.connected`
-   `device.heartbeat`
-   `agent.detected`
-   `agent.status_changed`
-   `task.dispatched`
-   `task.accepted`
-   `task.progress`
-   `task.awaiting_approval`
-   `task.completed`
-   `task.failed`
-   `session.output`
-   `session.closed`

Validar usuário, dispositivo, tarefa e escopo em cada evento.

------------------------------------------------------------------------

## 15. Experiência de primeiro acesso

1.  Colaborador acessa o AI Dev Center Web.
2.  Realiza login corporativo.
3.  Baixa o Desktop Agent.
4.  Instala o aplicativo.
5.  Faz login no Desktop Agent.
6.  Confirma o pareamento do dispositivo.
7.  O aplicativo detecta Claude Code, Codex e Cursor.
8.  A interface mostra quais ferramentas estão disponíveis.
9.  O colaborador autentica pelo fluxo oficial da ferramenta que deseja
    utilizar.
10. Seleciona pelo menos um agente utilizável.
11. Escolhe o agente padrão.
12. Autoriza um ou mais diretórios de projeto.
13. Cria ou cadastra seu primeiro projeto.
14. Abre um terminal ou inicia uma tarefa pelo NEXUS.

Se nenhuma ferramenta estiver disponível, a plataforma deverá orientar a
instalação e configuração, sem permitir execução de tarefas de IA até
que pelo menos uma integração esteja pronta.

------------------------------------------------------------------------

## 16. Backlog de implementação

### Fase 1 --- Fundação

-   [ ] Criar monorepo.
-   [ ] Configurar TypeScript.
-   [ ] Configurar lint e testes.
-   [ ] Criar Next.js.
-   [ ] Criar NestJS.
-   [ ] Criar PostgreSQL e Prisma.
-   [ ] Configurar Redis e BullMQ.
-   [ ] Definir contratos compartilhados.

### Fase 2 --- Identidade e usuários

-   [ ] Integrar provedor OIDC corporativo.
-   [ ] Criar gestão de usuários.
-   [ ] Implementar papéis e permissões.
-   [ ] Implementar sessões e revogação.
-   [ ] Criar auditoria de autenticação.

### Fase 3 --- Desktop Agent

-   [ ] Criar aplicativo Electron.
-   [ ] Implementar login.
-   [ ] Implementar pareamento seguro.
-   [ ] Implementar conexão WebSocket.
-   [ ] Implementar heartbeat.
-   [ ] Implementar reconexão.
-   [ ] Implementar revogação.
-   [ ] Criar instalador Windows.

### Fase 4 --- Integração de agentes

-   [ ] Criar contrato AgentAdapter.
-   [ ] Implementar detecção Claude Code.
-   [ ] Implementar autenticação local Claude Code.
-   [ ] Implementar detecção Codex.
-   [ ] Implementar autenticação local Codex.
-   [ ] Implementar detecção Cursor.
-   [ ] Implementar capacidades suportadas do Cursor.
-   [ ] Criar seleção de agente padrão.
-   [ ] Validar regra de pelo menos um agente utilizável.

### Fase 5 --- Projetos e terminal

-   [ ] Autorizar diretórios locais.
-   [ ] Cadastrar projetos.
-   [ ] Integrar Git.
-   [ ] Implementar node-pty.
-   [ ] Integrar xterm.js.
-   [ ] Criar sessões.
-   [ ] Implementar encerramento seguro.
-   [ ] Testar reconexão.

### Fase 6 --- NEXUS

-   [ ] Criar serviço orquestrador.
-   [ ] Criar fluxo de planejamento.
-   [ ] Criar modelo de tarefas.
-   [ ] Criar distribuição para Desktop Agent.
-   [ ] Criar eventos de progresso.
-   [ ] Criar cancelamento.
-   [ ] Criar recuperação de falhas.
-   [ ] Implementar seleção de agente.
-   [ ] Implementar aprovação humana.
-   [ ] Criar relatório final.

### Fase 7 --- Administração e observabilidade

-   [ ] Dashboard administrativo.
-   [ ] Gestão de dispositivos.
-   [ ] Monitoramento de serviços.
-   [ ] Histórico de tarefas.
-   [ ] Logs com redação de segredos.
-   [ ] Métricas de disponibilidade.
-   [ ] Alertas operacionais.

### Fase 8 --- Segurança e homologação

-   [ ] Testes de autorização entre usuários.
-   [ ] Testes de isolamento de dispositivos.
-   [ ] Testes de path traversal.
-   [ ] Testes de execução de comandos.
-   [ ] Testes de revogação.
-   [ ] Testes de vazamento de credenciais.
-   [ ] Testes de prompt injection.
-   [ ] Testes de desconexão e reconexão.
-   [ ] Revisão de dependências.
-   [ ] Revisão de segurança independente.
-   [ ] Homologação com usuários-piloto.

------------------------------------------------------------------------

## 17. Critérios de aceite do MVP

O MVP só será considerado pronto quando:

-   Dois ou mais colaboradores conseguirem usar a plataforma
    simultaneamente.
-   Cada colaborador tiver sua própria identidade.
-   Cada computador estiver vinculado ao usuário correto.
-   Os agentes forem executados localmente.
-   As credenciais permanecerem locais.
-   Cada usuário puder utilizar apenas um agente, se desejar.
-   A plataforma exigir pelo menos um agente utilizável para tarefas de
    IA.
-   O usuário puder selecionar agente por tarefa.
-   O NEXUS não encaminhar tarefas para ferramentas indisponíveis.
-   O terminal abrir no computador do colaborador.
-   Os projetos permanecerem nos computadores locais.
-   Um usuário não conseguir acessar projetos, sessões ou dispositivos
    de outro.
-   A desconexão do painel não provocar encerramento inesperado dos
    processos locais.
-   O usuário puder cancelar tarefas.
-   Operações críticas exigirem aprovação.
-   O administrador conseguir revogar um dispositivo.
-   Não houver exposição de credenciais nos logs.
-   Existir documentação de instalação, operação e recuperação.

------------------------------------------------------------------------

## 18. Riscos e decisões técnicas importantes

### Computador desligado

Se o computador estiver desligado, suspenso ou sem conexão, não será
possível iniciar tarefas nele. O NEXUS deve informar indisponibilidade e
aguardar ou permitir escolher outro dispositivo autorizado pelo próprio
usuário.

### Processos em segundo plano

O Desktop Agent deve gerenciar processos filhos de forma confiável.
Fechar a janela não deve necessariamente encerrar tarefas. O usuário
deve ter controle explícito sobre execução em segundo plano e
encerramento.

### Persistência

Sessões locais podem continuar após desconexão de rede enquanto o
computador e o processo estiverem ativos. Não prometer persistência após
reinicialização sem implementar recuperação específica.

### Diferenças entre ferramentas

Claude Code, Codex e Cursor possuem interfaces, modos de execução,
permissões e capacidades diferentes. Os adaptadores devem refletir essas
diferenças e não forçar uma abstração que esconda limitações reais.

### Licenciamento e contas

Cada colaborador utiliza sua própria conta e método de autenticação. A
empresa deve validar os termos, políticas de uso e condições comerciais
de cada fornecedor, especialmente antes de automatizar ou disponibilizar
ferramentas em contexto corporativo.

### Segurança

O Desktop Agent é um componente privilegiado em relação ao painel web
porque pode iniciar processos locais. Deve passar por revisão de
segurança antes de ser disponibilizado amplamente.

------------------------------------------------------------------------

## 19. Estratégia de entrega

Desenvolver em incrementos demonstráveis:

**Entrega 1:** Login corporativo, Desktop Agent conectado e detecção das
ferramentas.

**Entrega 2:** Seleção de projeto local, terminal e execução manual de
um agente.

**Entrega 3:** Integração com os três adaptadores, respeitando
capacidades individuais.

**Entrega 4:** NEXUS com planejamento, distribuição de uma tarefa e
acompanhamento.

**Entrega 5:** Aprovações, auditoria, administração e testes de
segurança.

Não começar pela orquestração complexa. Primeiro provar que o Desktop
Agent consegue executar uma ferramenta local com segurança e reportar
seu estado corretamente.

------------------------------------------------------------------------

## 20. Prompt mestre para iniciar o desenvolvimento

Utilize o texto abaixo como briefing para a ferramenta de
desenvolvimento escolhida:

> Desenvolva o AI Dev Center, uma plataforma interna corporativa para
> gerenciamento de agentes de desenvolvimento assistido por IA
> executados exclusivamente na máquina local de cada colaborador.
>
> A arquitetura possui três componentes: painel Web Next.js, backend
> NestJS e aplicativo Desktop Agent em Electron/Node.js. Um serviço
> NEXUS Orchestrator planeja e distribui tarefas, mas não executa código
> de projetos no servidor central.
>
> Cada colaborador deve autenticar individualmente, parear seu
> computador e manter suas próprias credenciais de Claude Code, OpenAI
> Codex e Cursor. Essas ferramentas são opcionais individualmente: o
> usuário pode utilizar apenas uma, duas ou todas. Entretanto, deve
> existir pelo menos um agente instalado, autenticado e compatível para
> executar tarefas de IA.
>
> O Desktop Agent detecta ferramentas, versões e capacidades, permite
> selecionar diretórios locais autorizados, inicia processos locais,
> gerencia terminais e sessões, acompanha a execução e envia eventos
> autenticados ao backend. As credenciais dos provedores permanecem na
> máquina do colaborador e nunca são transmitidas ao servidor.
>
> O NEXUS interpreta solicitações, cria planos, divide tarefas,
> seleciona somente agentes disponíveis e autorizados, distribui
> trabalhos ao Desktop Agent do usuário, acompanha resultados, solicita
> revisões e apresenta relatórios. Operações críticas exigem aprovação
> humana.
>
> Implementar autenticação OIDC corporativa, RBAC, pareamento e
> revogação de dispositivos, comunicação TLS/WSS, autorização por
> usuário e dispositivo, auditoria sem segredos, proteção contra path
> traversal, validação de comandos, limites de execução e políticas
> contra prompt injection.
>
> Utilizar PostgreSQL, Prisma, Redis, BullMQ, WebSocket, node-pty e
> xterm.js. Criar adaptadores independentes para Claude Code, Codex e
> Cursor, respeitando as interfaces e capacidades oficiais de cada
> ferramenta.
>
> O sistema deve ser multiusuário no painel, mas a execução é local e
> individual. Nenhum usuário pode acessar arquivos, sessões, credenciais
> ou dispositivos de outro colaborador.
>
> Desenvolva por fases, começando pela fundação, autenticação e Desktop
> Agent. Antes de implementar integrações, consulte a documentação
> oficial atual de cada ferramenta. Não invente capacidades de CLI ou
> APIs. Escreva testes, documentação e critérios de aceite para cada
> fase.
>
> Priorize segurança, isolamento, rastreabilidade, manutenção e
> confiabilidade. Não implemente execução remota irrestrita nem
> armazenamento central de credenciais pessoais.

------------------------------------------------------------------------

## 21. Links oficiais e repositórios de referência

### Base e interface

-   AgentDeck: https://github.com/DuarteSantos8/agentdeck
-   Electron: https://github.com/electron/electron
-   xterm.js: https://github.com/xtermjs/xterm.js
-   node-pty: https://github.com/microsoft/node-pty

### Agentes

-   Codex: https://github.com/openai/codex
-   Claude Code: https://code.claude.com/docs
-   Claude Agent SDK:
    https://platform.claude.com/docs/en/agent-sdk/overview
-   Codex CLI: https://developers.openai.com/codex/cli
-   Cursor CLI: https://cursor.com/docs/cli

### Backend e infraestrutura

-   NestJS: https://github.com/nestjs/nest
-   Next.js: https://github.com/vercel/next.js
-   PostgreSQL: https://www.postgresql.org/
-   Prisma: https://github.com/prisma/prisma
-   Redis: https://github.com/redis/redis
-   BullMQ: https://github.com/taskforcesh/bullmq
-   Docker: https://github.com/moby/moby
-   Keycloak: https://github.com/keycloak/keycloak
-   OpenTelemetry JS: https://github.com/open-telemetry/opentelemetry-js

------------------------------------------------------------------------

## 22. Definição final do produto

**AI Dev Center** é uma central corporativa de desenvolvimento assistido
por IA, com execução local, identidade individual, credenciais próprias
e orquestração inteligente.

**NEXUS** é o agente responsável por transformar solicitações em planos
e coordenar os agentes autorizados.

**Desktop Agent** é o elo seguro entre a plataforma central e as
ferramentas instaladas no computador de cada colaborador.

O princípio que não pode ser quebrado:

> A plataforma central coordena. O computador do colaborador executa. As
> credenciais pertencem ao colaborador. As permissões sempre limitam o
> que o agente pode fazer.
