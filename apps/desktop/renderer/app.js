/* AI Dev Center Desktop — renderer (sem Node; usa apenas window.adc exposto pelo preload). */
(() => {
'use strict';

const adc = window.adc;
let state = null;
let tab = 'overview';
let activeTerm = null;
const termView = { term: null, fit: null, id: null };

const TABS = [
  ['overview', 'Visão geral'],
  ['agents', 'Agentes'],
  ['projects', 'Projetos'],
  ['tasks', 'Tarefas'],
  ['terminal', 'Terminal'],
  ['security', 'Segurança'],
];
const AGENT_LABEL = { 'claude-code': 'Claude Code', codex: 'OpenAI Codex', copilot: 'GitHub Copilot', gemini: 'Gemini CLI', cursor: 'Cursor' };
const AGENT_LETTER = { 'claude-code': 'C', codex: 'X', copilot: 'Gh', gemini: 'G', cursor: 'Cu' };
const SHELLS = { powershell: 'Windows PowerShell', pwsh: 'PowerShell 7', cmd: 'Prompt de Comando', 'git-bash': 'Git Bash', 'claude-code': 'Claude Code (interativo)', codex: 'Codex (interativo)', copilot: 'GitHub Copilot (interativo)', gemini: 'Gemini CLI (interativo)', cursor: 'Cursor Agent (interativo)' };

// ---------- utilidades ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const ago = (iso) => {
  if (!iso) return '—';
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  if (s < 60) return `há ${s}s`;
  if (s < 3600) return `há ${Math.round(s / 60)} min`;
  return `há ${Math.round(s / 3600)} h`;
};
const avatar = (type) => `<span class="avatar av-${type}">${AGENT_LETTER[type] || '?'}</span>`;
async function call(fn, ...args) {
  const r = await fn(...args);
  if (!r.ok) {
    alert(r.error);
    throw new Error(r.error);
  }
  return r.data;
}
function agentState(a) {
  if (a.installStatus === 'NOT_INSTALLED') return ['Não instalado', ''];
  if (a.installStatus === 'OUTDATED') return ['Desatualizado', 'warn'];
  if (a.authStatus === 'PENDING') return ['Autenticação pendente', 'warn'];
  if (a.authStatus !== 'AUTHENTICATED') return ['Autenticação não confirmada', 'warn'];
  if (a.busy) return ['Executando', 'info'];
  if (!a.capabilities.headlessExecution) return ['Sem automação oficial', 'warn'];
  return ['Disponível', 'ok'];
}

// ---------- layout ----------
function renderNav() {
  const nav = document.getElementById('nav');
  const active = state?.tasks.active.length || 0;
  nav.innerHTML = TABS.map(([k, l]) => `<button data-tab="${k}" class="${tab === k ? 'active' : ''}">${l}${k === 'tasks' && active ? `<span class="count">${active}</span>` : ''}</button>`).join('');
  nav.querySelectorAll('button').forEach((b) => (b.onclick = () => { tab = b.dataset.tab; render(); }));
  const pill = document.getElementById('conn-pill');
  const c = state?.connection;
  const paused = state?.settings.paused;
  const [label, tone] =
    c === 'connected' ? (paused ? ['Pausado', 'warn'] : ['Conectado', 'ok']) : c === 'connecting' ? ['Conectando…', 'info'] : c === 'pairing' ? ['Pareando…', 'info'] : c === 'revoked' ? ['Revogado', 'bad'] : c === 'unpaired' ? ['Não pareado', ''] : ['Desconectado', 'bad'];
  pill.innerHTML = `<span class="dot ${tone}"></span><div><div style="color:var(--fg)">${label}</div><div class="small">${esc(state?.userName || state?.deviceName || '')}</div></div>`;
}

function render() {
  if (!state) return;
  renderNav();
  const main = document.getElementById('main');
  const paired = ['connected', 'connecting', 'disconnected', 'error'].includes(state.connection) && state.deviceId;
  if (!paired && tab !== 'security') {
    main.innerHTML = pairingView();
    bindPairing();
    return;
  }
  if (tab !== 'terminal') disposeTerm();
  const views = { overview, agents, projects, tasks, terminal, security };
  main.innerHTML = views[tab]();
  bind[tab]?.();
}

// ---------- pareamento ----------
function pairingView() {
  const p = state.pairing;
  if (p) {
    return `<div class="pair-wrap card">
      <div class="orb" style="margin:0 auto 14px;width:44px;height:44px"></div>
      <h1>Confirme no painel</h1>
      <p class="sub" style="margin:4px auto 0">Abrimos o AI Dev Center no seu navegador. Verifique se o código é o mesmo e aprove.</p>
      <div class="code">${esc(p.userCode)}</div>
      <p class="muted small">Expira ${new Date(p.expiresAt).toLocaleTimeString('pt-BR')}</p>
      <div style="display:flex;gap:8px;justify-content:center;margin-top:14px">
        <button class="btn" id="open-verify">Abrir página de confirmação</button>
        <button class="btn" id="cancel-pair">Cancelar</button>
      </div></div>`;
  }
  return `<div class="pair-wrap">
    <div class="orb" style="margin:0 auto 18px;width:52px;height:52px"></div>
    <h1>Conecte este computador</h1>
    <p class="sub" style="margin:6px auto 22px">Os agentes de IA continuarão rodando aqui, com as suas credenciais. A plataforma só coordena.</p>
    ${state.lastError ? `<div class="err">${esc(state.lastError)}</div>` : ''}
    <div class="card" style="text-align:left">
      <label class="muted small">URL do servidor AI Dev Center</label>
      <input id="server-url" style="width:100%;margin:6px 0 12px" placeholder="https://aidevcenter.suaempresa.com.br" value="${esc(state.serverUrl || 'http://localhost:4000')}" />
      <label class="muted small">Nome deste computador</label>
      <input id="device-name" style="width:100%;margin:6px 0 16px" value="${esc(state.deviceName)}" />
      <button class="btn primary full" id="start-pair">Parear computador</button>
    </div></div>`;
}
function bindPairing() {
  document.getElementById('start-pair')?.addEventListener('click', async () => {
    await call(adc.deviceName, document.getElementById('device-name').value);
    await call(adc.pair, document.getElementById('server-url').value);
  });
  document.getElementById('cancel-pair')?.addEventListener('click', () => call(adc.cancelPairing));
  document.getElementById('open-verify')?.addEventListener('click', () => window.open(state.pairing.verificationUrl));
}

// ---------- telas ----------
function overview() {
  const usable = state.agents.filter((a) => agentState(a)[1] === 'ok' || a.busy);
  return `<h1>Olá${state.userName ? ', ' + esc(state.userName.split(' ')[0]) : ''}</h1>
  <p class="sub">Este computador está vinculado à sua conta. Fechar esta janela não interrompe tarefas — o agente continua na bandeja.</p>
  ${state.lastError ? `<div class="err">${esc(state.lastError)}</div>` : ''}
  <div class="grid g4">
    ${stat('Agentes utilizáveis', `${usable.length}/${state.agents.length || 3}`)}
    ${stat('Projetos autorizados', state.projects.length)}
    ${stat('Tarefas em execução', state.tasks.active.length)}
    ${stat('Terminais abertos', state.terminals.length)}
  </div>
  <div class="grid g2" style="margin-top:16px">
    <div class="card"><div class="card-head"><h2>Agentes</h2><button class="btn small" id="go-agents">Detalhes</button></div>
      ${state.agents.map((a) => { const [l, t] = agentState(a); return `<div class="row">${avatar(a.agentType)}<div class="grow">${AGENT_LABEL[a.agentType]} <span class="muted small">${a.version ? 'v' + esc(a.version) : ''}</span></div><span class="badge ${t}">${l}</span></div>`; }).join('') || '<div class="muted">Detectando…</div>'}
    </div>
    <div class="card"><div class="card-head"><h2>Atividade</h2></div>
      ${[...state.tasks.active, ...state.tasks.recent].slice(0, 6).map((t) => `<div class="row"><span class="dot ${t.status === 'running' ? 'ok' : t.status === 'completed' ? 'info' : t.status === 'failed' ? 'bad' : ''}"></span><div class="grow truncate">${esc(t.title)}<div class="muted small">${esc(t.agent)} · ${esc(t.projectName)}</div></div><span class="muted small">${ago(t.finishedAt || t.startedAt)}</span></div>`).join('') || '<div class="muted">Nenhuma tarefa ainda. Crie missões pelo painel web (NEXUS).</div>'}
    </div>
  </div>
  <div class="card"><div class="card-head"><h2>Conexão</h2><div style="display:flex;gap:8px"><button class="btn small" id="open-web">Abrir painel web</button><button class="btn small" id="reconnect">Reconectar</button></div></div>
    <div class="muted small mono">${esc(state.serverUrl)} · dispositivo ${esc(state.deviceId)} · ${esc(state.os)} · v${esc(state.version)}</div>
  </div>`;
}
const stat = (label, value) => `<div class="card stat"><div class="label">${label}</div><div class="value">${value}</div></div>`;

function agents() {
  const CAPS = [['headlessExecution', 'Execução automatizada'], ['readOnlyMode', 'Somente leitura garantido'], ['workspaceWrite', 'Escrita no projeto'], ['structuredOutput', 'Saída estruturada'], ['interactiveSession', 'Sessão interativa']];
  return `<div class="card-head"><div><h1>Agentes</h1><p class="sub">Detectados neste computador. Credenciais ficam com cada ferramenta — o AI Dev Center só lê o estado (autenticado ou não).</p></div><button class="btn" id="detect">Detectar novamente</button></div>
  <div class="grid g3">${state.agents.map((a) => { const [l, t] = agentState(a); return `<div class="card">
    <div style="display:flex;gap:10px;align-items:center">${avatar(a.agentType)}<div><div style="font-weight:600">${AGENT_LABEL[a.agentType]}</div><span class="badge ${t}">${l}</span> <span class="muted small">${a.version ? 'v' + esc(a.version) : ''}</span></div></div>
    <div style="margin-top:12px">${CAPS.map(([k, label]) => `<div class="small ${a.capabilities[k] ? '' : 'muted'}">${a.capabilities[k] ? '✔' : '—'} ${label}</div>`).join('')}</div>
    ${a.components?.length ? `<div style="margin-top:10px;border-top:1px solid var(--line);padding-top:8px">${a.components.map((c) => `<div class="small muted">${esc(c.name)}: ${c.detected ? 'detectado' : 'não detectado'}</div>`).join('')}</div>` : ''}
    <div class="small muted" style="margin-top:10px">${a.capabilities.notes.map(esc).join('<br>')}</div></div>`; }).join('')}</div>
  <p class="muted small">Última detecção: ${ago(state.agentsDetectedAt)}</p>`;
}

function projects() {
  return `<div class="card"><div class="card-head"><div><h2>Pastas de trabalho</h2><div class="muted small">O painel web pode criar e importar projetos dentro destas pastas.</div></div><button class="btn" id="add-root">+ Pasta de trabalho</button></div>
    ${(state.roots || []).map((r) => `<div class="row"><span style="font-size:18px">🗂️</span><div class="grow mono small truncate">${esc(r.path)}</div><button class="btn small danger" data-remove-root="${esc(r.id)}">Remover</button></div>`).join('') || '<div class="muted small">Nenhuma. Adicione, por exemplo, a pasta onde você guarda seus projetos.</div>'}</div>
  <div class="card-head"><div><h1>Projetos autorizados</h1><p class="sub">Somente estas pastas podem ser usadas por tarefas e terminais. O servidor recebe apenas o nome e metadados Git — nunca o conteúdo.</p></div><button class="btn primary" id="add-project">+ Autorizar pasta</button></div>
  <div class="card">${state.projects.map((p) => `<div class="row"><span style="font-size:18px">📁</span><div class="grow"><div>${esc(p.name)}</div><div class="muted small mono truncate">${esc(p.path)}</div></div><span class="muted small">${ago(p.addedAt)}</span><button class="btn small danger" data-remove="${esc(p.id)}">Remover</button></div>`).join('') || '<div class="muted">Nenhuma pasta autorizada.</div>'}</div>`;
}

function tasks() {
  const list = (arr) => arr.map((t) => `<div class="card">
    ${t.status === 'running' ? '<div class="running-bar"></div>' : ''}
    <div class="card-head"><div class="grow"><div style="font-weight:600">${esc(t.title)}</div><div class="muted small">${esc(t.kind)} · ${esc(t.agent)} · ${esc(t.projectName)} · ${esc(t.workspace || '')}</div></div>
      <span class="badge ${t.status === 'completed' ? 'ok' : t.status === 'failed' ? 'bad' : t.status === 'cancelled' ? '' : 'info'}">${t.status}</span>
      ${['running', 'preparing', 'confirming'].includes(t.status) ? `<button class="btn small danger" data-cancel="${esc(t.taskId)}">Interromper</button>` : ''}</div>
    ${t.error ? `<div class="err">${esc(t.error)}</div>` : ''}
    <div class="log" data-log="${esc(t.taskId)}">${t.events.map(ev).join('')}</div></div>`).join('');
  return `<h1>Tarefas</h1><p class="sub">Executadas neste computador por solicitação do NEXUS. Cada uma foi revalidada localmente antes de iniciar.</p>
    ${list(state.tasks.active) || '<div class="card muted">Nenhuma tarefa em execução.</div>'}
    ${state.tasks.recent.length ? `<h2 style="margin:22px 0 10px">Recentes</h2>${list(state.tasks.recent.slice(0, 10))}` : ''}`;
}
const ev = (e) => `<div class="k-${esc(e.kind)}">[${new Date(e.ts).toLocaleTimeString('pt-BR')}] ${esc(e.text)}</div>`;

function terminal() {
  return `<h1>Terminal</h1><p class="sub">Sessões abertas aqui ou pelo painel web (marcadas como remotas). Terminais locais não transmitem nada ao servidor.</p>
  <div class="grid" style="grid-template-columns:260px 1fr">
    <div>
      <div class="card"><h2 style="margin-bottom:10px">Nova sessão local</h2>
        <select id="t-project" style="width:100%;margin-bottom:8px">${state.projects.map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('')}</select>
        <select id="t-shell" style="width:100%;margin-bottom:10px">${Object.entries(SHELLS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
        <button class="btn primary full" id="t-open" ${state.projects.length ? '' : 'disabled'}>Abrir</button></div>
      <div class="card">${state.terminals.map((t) => `<div class="row" style="cursor:pointer" data-term="${esc(t.sessionId)}"><span class="dot ok"></span><div class="grow"><div class="truncate">${esc(t.label)}</div><div class="muted small">${esc(t.projectName)} · ${t.origin === 'remote' ? 'remoto' : 'local'}</div></div><button class="btn small" data-kill="${esc(t.sessionId)}">✕</button></div>`).join('') || '<div class="muted small">Nenhuma sessão.</div>'}</div>
    </div>
    <div class="term-shell" id="term-host"></div>
  </div>`;
}

function security() {
  const s = state.settings;
  const sw = (key, label, desc) => `<div class="switch" data-setting="${key}"><div><div>${label}</div><div class="muted small">${desc}</div></div><div class="toggle ${s[key] ? 'on' : ''}"></div></div>`;
  return `<h1>Segurança e controle</h1><p class="sub">Você tem a palavra final sobre o que roda neste computador.</p>
  <div class="card">
    ${sw('paused', 'Pausar agente', 'Recusa novas tarefas e terminais remotos até ser retomado.')}
    ${sw('requireLocalConfirmForWrite', 'Confirmar localmente tarefas que alteram arquivos', 'Além das aprovações no painel, pede confirmação nesta máquina antes de qualquer escrita.')}
    ${sw('allowRemoteTerminal', 'Permitir terminal pelo painel web', 'Quando desligado, terminais só podem ser abertos aqui.')}
    ${sw('closeToTray', 'Manter na bandeja ao fechar a janela', 'Tarefas continuam rodando em segundo plano.')}
  </div>
  <div class="card"><div class="card-head"><h2>Política da empresa</h2></div>
    <div class="small muted">Agentes permitidos: ${state.policy.allowedAgents.map((a) => AGENT_LABEL[a]).join(', ')} · Máx. ${state.policy.maxParallelTasksPerDevice} tarefas paralelas · Limite de ${state.policy.maxTaskDurationMinutes} min por tarefa · Terminal remoto ${state.policy.allowRemoteTerminal ? 'permitido' : 'bloqueado'}</div>
  </div>
  <div class="card"><div class="card-head"><h2>Logs locais</h2><button class="btn small" id="open-logs">Abrir pasta</button></div><div class="small muted mono">${esc(state.logsDir)}</div><div class="small muted">Gravados com redação automática de segredos; mantidos por 14 dias.</div></div>
  ${state.deviceId ? `<div class="card"><div class="card-head"><div><h2>Desvincular este computador</h2><div class="small muted">Remove o token deste dispositivo. Será preciso parear novamente.</div></div><button class="btn danger" id="unpair">Desvincular</button></div></div>` : ''}`;
}

// ---------- eventos por tela ----------
const bind = {
  overview() {
    document.getElementById('go-agents').onclick = () => { tab = 'agents'; render(); };
    document.getElementById('open-web').onclick = () => call(adc.openWeb);
    document.getElementById('reconnect').onclick = () => call(adc.reconnect);
  },
  agents() {
    document.getElementById('detect').onclick = (e) => { e.target.textContent = 'Detectando…'; call(adc.detect); };
  },
  projects() {
    document.getElementById('add-project').onclick = () => call(adc.addProject);
    document.getElementById('add-root').onclick = () => call(adc.addRoot);
    document.querySelectorAll('[data-remove-root]').forEach((b) => (b.onclick = () => call(adc.removeRoot, b.dataset.removeRoot)));
    document.querySelectorAll('[data-remove]').forEach((b) => (b.onclick = () => confirm('Remover a autorização desta pasta? Nenhum arquivo será apagado.') && call(adc.removeProject, b.dataset.remove)));
  },
  tasks() {
    document.querySelectorAll('[data-cancel]').forEach((b) => (b.onclick = () => call(adc.cancelTask, b.dataset.cancel)));
    document.querySelectorAll('.log').forEach((l) => (l.scrollTop = l.scrollHeight));
  },
  terminal() {
    document.getElementById('t-open').onclick = async () => {
      const v = await call(adc.termOpen, document.getElementById('t-project').value, document.getElementById('t-shell').value);
      activeTerm = v.sessionId;
    };
    document.querySelectorAll('[data-term]').forEach((r) => (r.onclick = () => { activeTerm = r.dataset.term; attachTerm(); }));
    document.querySelectorAll('[data-kill]').forEach((b) => (b.onclick = (e) => { e.stopPropagation(); call(adc.termClose, b.dataset.kill); }));
    if (!activeTerm && state.terminals.length) activeTerm = state.terminals[0].sessionId;
    attachTerm(true);
  },
  security() {
    document.querySelectorAll('[data-setting]').forEach((r) => (r.onclick = () => call(adc.settings, { [r.dataset.setting]: !state.settings[r.dataset.setting] })));
    document.getElementById('open-logs').onclick = () => call(adc.openLogs);
    const u = document.getElementById('unpair');
    if (u) u.onclick = () => call(adc.unpair);
  },
};

// ---------- terminal (xterm.js) ----------
function disposeTerm() {
  termView.term?.dispose();
  termView.term = null;
  termView.id = null;
}
async function attachTerm(reattachHost) {
  const host = document.getElementById('term-host');
  if (!host || !activeTerm || !window.Terminal) return;
  if (termView.id === activeTerm && termView.term && !reattachHost) return;
  disposeTerm();
  const term = new window.Terminal({ fontFamily: 'Cascadia Code, Consolas, monospace', fontSize: 13, cursorBlink: true, theme: { background: '#05060a', cursor: '#8b7bff' } });
  const fit = new window.FitAddon.FitAddon();
  term.loadAddon(fit);
  term.open(host);
  fit.fit();
  const id = activeTerm;
  termView.term = term;
  termView.fit = fit;
  termView.id = id;
  const buf = await adc.termBuffer(id);
  if (buf.ok && buf.data) term.write(buf.data);
  term.onData((d) => adc.termInput(id, d));
  adc.termResize(id, term.cols, term.rows);
  term.focus();
}
window.addEventListener('resize', () => {
  if (termView.term && termView.fit) {
    termView.fit.fit();
    adc.termResize(termView.id, termView.term.cols, termView.term.rows);
  }
});

// ---------- ciclo ----------
document.getElementById('btn-emergency').onclick = () => {
  if (confirm('Encerrar TODAS as tarefas e sessões remotas e pausar o agente?')) call(adc.emergencyStop);
};
adc.onTermData((id, data) => {
  if (termView.term && termView.id === id) termView.term.write(data);
});
adc.onTaskEvent((taskId, e) => {
  const log = document.querySelector(`[data-log="${CSS.escape(taskId)}"]`);
  if (log) {
    log.insertAdjacentHTML('beforeend', ev(e));
    log.scrollTop = log.scrollHeight;
  }
});
adc.onState((s) => {
  const prevTerms = state?.terminals.map((t) => t.sessionId).join();
  state = s;
  // Evita re-render do terminal a cada evento (preserva o xterm ativo).
  if (tab === 'terminal' && prevTerms === s.terminals.map((t) => t.sessionId).join()) {
    renderNav();
    return;
  }
  if (tab === 'tasks' && document.activeElement?.tagName === 'INPUT') return;
  render();
});
adc.state().then((r) => {
  state = r.data;
  render();
});
})();
