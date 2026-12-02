#!/usr/bin/env node
/**
 * adc-agent — modo headless do Desktop Agent (mesmo núcleo do app Electron).
 * Útil para testes automatizados, estações Linux e diagnóstico.
 *
 *   adc-agent pair <url-do-servidor>     Pareia este computador
 *   adc-agent add-project <pasta>        Autoriza um diretório de projeto
 *   adc-agent add-root <pasta>           Autoriza uma pasta de trabalho (o navegador cria projetos nela)
 *   adc-agent detect                     Detecta Claude Code / Codex / Cursor
 *   adc-agent run                        Conecta e executa tarefas do NEXUS
 *   adc-agent status | unpair
 *
 * Opções: --data-dir <pasta> (padrão: ~/.ai-dev-center-cli)
 */
import * as os from 'node:os';
import * as path from 'node:path';
import * as readline from 'node:readline/promises';
import { spawn } from 'node:child_process';
import { DesktopAgent } from './core/agent';
import type { DesktopHost } from './core/host';

const VERSION = '0.1.0';

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const dataDir = arg('--data-dir') ?? process.env.ADC_DATA_DIR ?? path.join(os.homedir(), '.ai-dev-center-cli');

const cliHost: DesktopHost = {
  kind: 'cli',
  dataDir,
  async confirm({ title, message, detail }) {
    if (!process.stdin.isTTY) {
      console.log(`⚠ ${title}: confirmação local necessária, mas não há terminal interativo — recusado.`);
      return false;
    }
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const answer = await rl.question(`\n⚠ ${title}\n${message}\n${detail ?? ''}\nPermitir? (s/N) `);
    rl.close();
    return /^s(im)?$/i.test(answer.trim());
  },
  async pickFolder() {
    return null;
  },
  notify(title, body) {
    console.log(`🔔 ${title} — ${body}`);
  },
  openExternal(url) {
    if (!/^https?:\/\//.test(url)) return;
    const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
    try {
      spawn(cmd[0] as string, cmd[1] as string[], { stdio: 'ignore', detached: true }).unref();
    } catch {
      /* sem navegador */
    }
  },
  canEncrypt: () => false,
  encrypt: () => {
    throw new Error('indisponível');
  },
  decrypt: () => {
    throw new Error('indisponível');
  },
};

async function main() {
  const command = process.argv[2];
  const agent = new DesktopAgent(cliHost, VERSION, { echoLogs: command === 'run' });

  switch (command) {
    case 'pair': {
      const url = process.argv[3];
      if (!url) throw new Error('Uso: adc-agent pair <url-do-servidor>');
      await agent.startPairing(url);
      const s = agent.state();
      console.log(`\nCódigo de pareamento: ${s.pairing?.userCode}\nConfirme em: ${s.pairing?.verificationUrl}\nAguardando aprovação…`);
      await new Promise<void>((resolve) => {
        agent.on('state', (st) => {
          if (st.connection === 'connected') {
            console.log(`✔ Pareado e conectado como ${st.userName}.`);
            resolve();
          } else if (st.connection === 'unpaired' && st.lastError) {
            console.error(`✖ ${st.lastError}`);
            resolve();
          }
        });
      });
      await agent.shutdown();
      process.exit(0);
      break;
    }
    case 'add-project': {
      const dir = process.argv[3];
      if (!dir) throw new Error('Uso: adc-agent add-project <pasta>');
      const p = await agent.addProject(path.resolve(dir));
      console.log(`✔ Projeto autorizado: ${p.name} (${p.id})\n  Será sincronizado com o painel na próxima conexão.`);
      process.exit(0);
      break;
    }
    case 'add-root': {
      const dir = process.argv[3];
      if (!dir) throw new Error('Uso: adc-agent add-root <pasta>');
      const r = await agent.addRoot(path.resolve(dir), false);
      console.log(`✔ Pasta de trabalho autorizada: ${r.name} — o painel web já pode criar e importar projetos nela.`);
      process.exit(0);
      break;
    }
    case 'detect': {
      const reports = await agent.registry.detectAll();
      for (const r of reports) {
        console.log(`${r.agentType.padEnd(12)} ${r.installStatus.padEnd(14)} v${r.version ?? '-'}  auth=${r.authStatus} (${r.authMethod})  headless=${r.capabilities.headlessExecution}`);
      }
      process.exit(0);
      break;
    }
    case 'status': {
      const s = agent.state();
      console.log(JSON.stringify({ serverUrl: s.serverUrl, deviceId: s.deviceId, user: s.userName, projects: s.projects.map((p) => p.name), settings: s.settings }, null, 2));
      process.exit(0);
      break;
    }
    case 'unpair': {
      await agent.unpair();
      console.log('✔ Credenciais locais removidas.');
      process.exit(0);
      break;
    }
    case 'run': {
      let last = '';
      agent.on('state', (s) => {
        const line = `${s.connection}${s.lastError ? ` — ${s.lastError}` : ''}`;
        if (line !== last) console.log(`[conexão] ${line}`);
        last = line;
      });
      agent.tasks.on('task-event', (taskId: string, e: { kind: string; text: string }) => {
        if (e.kind !== 'thinking') console.log(`  [${taskId.slice(-6)}] ${e.kind}: ${e.text.split('\n')[0].slice(0, 160)}`);
      });
      await agent.start();
      const stop = async () => {
        console.log('\nEncerrando…');
        await agent.shutdown();
        process.exit(0);
      };
      process.on('SIGINT', stop);
      process.on('SIGTERM', stop);
      break;
    }
    default:
      console.log('Uso: adc-agent <pair|add-project|detect|run|status|unpair> [--data-dir <pasta>]');
      process.exit(command ? 1 : 0);
  }
}

main().catch((err) => {
  console.error(`✖ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
