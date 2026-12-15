import { initTerminal } from './terminal.js';
import { mergeHistory } from './history.mjs';

const byId = (id) => document.getElementById(id);
const promptBox = byId('prompt');
const timeline = byId('timeline');
const messages = byId('messages');
const connections = byId('connections');
const historyPanel = byId('history-panel');
const providers = {
  codex: { name: 'ChatGPT', glyph: '◎', client: 'Codex CLI' },
  claude: { name: 'Claude', glyph: '✳', client: 'Claude Code' },
  gemini: { name: 'Gemini', glyph: '✦', client: 'Antigravity CLI' },
};
const statusLabels = {
  connected: 'Conta conectada',
  available: 'Cliente encontrado',
  login: 'Aguardando login',
  missing: 'Instalação necessária',
};
const storageKey = 'ponto-ia-conversas-v1';
const desktop = location.pathname === '/desktop';
const cached = load();
const initialWorkspace = await readWorkspace();
const chats = mergeHistory(cached, initialWorkspace.chats);
const cards = new Map();
let active = chats.find((chat) => '#' + chat.id === location.hash) || chats[0] || null;
let selected = active?.turns.at(-1)?.answers[0]?.id || 'codex';
let comparing = active?.turns.at(-1)?.answers.length === 3;
let ongoing = null;
let noticeTimer;
let terminal;
let workspaceWrites = Promise.resolve();

if (desktop) {
  document.body.classList.add('desktop-app');
  document.querySelector('.brand').setAttribute('href', '/desktop');
  byId('open-window').hidden = true;
  byId('terminal-intro').querySelector('h2').textContent = 'Conversa IA';
  historyPanel.append(document.querySelector('.site-links').cloneNode(true));
}

async function readWorkspace() {
  try {
    const response = await fetch('/api/workspace', { signal: AbortSignal.timeout(3000) });
    if (response.ok) return await response.json();
  } catch { /* The last local copy keeps the history accessible. */ }
  return { chats: [], layouts: {} };
}

function load() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey) || '[]');
    if (Array.isArray(data)) {
      for (const [index, thread] of data.entries()) {
        thread.id ||= crypto.randomUUID();
        thread.updated ||= Date.now() - index * 1000;
        for (const [position, turn] of thread.turns.entries()) {
          turn.id ||= crypto.randomUUID();
          turn.created ||= thread.updated - thread.turns.length + position;
          turn.updated ||= turn.created;
          for (const answer of turn.answers) {
            if (answer.state === 'waiting') {
              answer.state = 'error';
              answer.error = 'A página foi fechada durante a resposta.';
            }
          }
        }
      }
      return data;
    }
  } catch { /* Storage can be disabled in the browser. */ }
  return [];
}

function publishWorkspace(patch) {
  const body = JSON.stringify(patch);
  workspaceWrites = workspaceWrites.then(async () => {
    const response = await fetch('/api/workspace', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body });
    if (!response.ok) throw new Error('Falha ao gravar.');
  }).catch(() => notify('O Ponto IA não conseguiu compartilhar a última alteração entre janelas.'));
}

async function refreshHistory() {
  if (ongoing) return;
  const latest = await readWorkspace();
  if (ongoing || !latest.chats.length) return;
  const merged = mergeHistory(chats, latest.chats);
  if (JSON.stringify(merged) === JSON.stringify(chats)) return;
  const activeId = active?.id;
  chats.splice(0, chats.length, ...merged);
  if (activeId) active = chats.find((thread) => thread.id === activeId) || active;
  save();
  renderHistory();
  renderTimeline();
}

function save() {
  try { localStorage.setItem(storageKey, JSON.stringify(chats)); }
  catch { notify('O navegador está sem espaço ou bloqueou o histórico.'); }
}

function element(tag, className, content) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (content !== undefined) node.textContent = content;
  return node;
}

function icon(id) {
  const span = element('span', 'glyph ' + id, providers[id].glyph);
  span.setAttribute('aria-hidden', 'true');
  return span;
}

function notify(text) {
  const notice = byId('notice');
  clearTimeout(noticeTimer);
  notice.textContent = text;
  notice.hidden = false;
  noticeTimer = setTimeout(() => { notice.hidden = true; }, 4600);
}

function renderHistory() {
  for (const list of [byId('history-list'), byId('mobile-history')]) {
    list.replaceChildren();
    if (!chats.length) list.append(element('p', 'history-empty', 'Nenhuma conversa ainda.'));
    for (const thread of chats) {
      const button = element('button', 'history-row', thread.title);
      button.type = 'button';
      button.title = thread.title;
      if (thread === active) button.setAttribute('aria-current', 'true');
      button.addEventListener('click', () => switchThread(thread));
      list.append(button);
    }
  }
}

function switchThread(thread) {
  active = thread;
  if (historyPanel.open) historyPanel.close();
  const lastTurn = thread?.turns.at(-1);
  comparing = lastTurn?.answers.length === 3;
  selected = lastTurn?.answers[0]?.id || 'codex';
  promptBox.value = '';
  terminal?.clear();
  renderHistory();
  renderTimeline();
  renderComposer();
  promptBox.focus();
}

function renderComposer() {
  for (const chip of document.querySelectorAll('.provider-chip')) {
    chip.setAttribute('aria-pressed', comparing || selected === chip.dataset.id);
  }
  byId('compare').setAttribute('aria-pressed', comparing);
  promptBox.placeholder = comparing
    ? 'Envie a mesma pergunta às três IAs...'
    : 'Pergunte ao ' + providers[selected].name + '...';
  byId('compose-hint').textContent = comparing
    ? 'ChatGPT · Claude · Gemini' : providers[selected].client;
  byId('send').disabled = Boolean(ongoing) || !promptBox.value.trim();
  byId('stop').hidden = !ongoing;
}

function nearBottom() {
  return timeline.scrollHeight - timeline.scrollTop - timeline.clientHeight < 100;
}

function scrollToEnd() {
  timeline.scrollTop = timeline.scrollHeight;
}

function renderTimeline() {
  byId('thread-label').textContent = active?.title || 'Nova conversa';
  byId('empty').hidden = desktop || Boolean(active?.turns.length);
  byId('terminal-intro').hidden = !desktop || Boolean(active?.turns.length);
  messages.hidden = !active?.turns.length;
  cards.clear();
  messages.replaceChildren();
  for (const turn of active?.turns || []) {
    const row = element('section', 'turn');
    row.append(element('p', 'question', turn.prompt));
    const answers = element('div', turn.answers.length > 1 ? 'answers compare-view' : 'answers');
    for (const answer of turn.answers) {
      const card = element('article', 'answer');
      const head = element('div', 'answer-head');
      const copy = element('button', 'copy', 'Copiar');
      copy.type = 'button';
      copy.setAttribute('aria-label', 'Copiar resposta de ' + providers[answer.id].name);
      copy.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(answer.text);
          notify('Resposta copiada.');
        } catch { notify('Selecione o texto para copiar a resposta.'); }
      });
      head.append(icon(answer.id), element('strong', '', providers[answer.id].name), copy);
      const body = element('div', 'answer-body');
      card.append(head, body);
      answers.append(card);
      cards.set(answer, { body, copy });
      updateAnswer(answer);
    }
    row.append(answers);
    messages.append(row);
  }
  terminal?.refresh();
  scrollToEnd();
}

function inlineText(node, text) {
  const tokens = /(\*\*.+?\*\*|\x60[^\x60\n]+\x60)/g;
  let cursor = 0;
  for (const match of text.matchAll(tokens)) {
    node.append(text.slice(cursor, match.index));
    const token = match[0];
    node.append(token.startsWith('**')
      ? element('strong', '', token.slice(2, -2))
      : element('code', '', token.slice(1, -1)));
    cursor = match.index + token.length;
  }
  node.append(text.slice(cursor));
}

function formatAnswer(body, text) {
  const sections = text.replace(/\r\n/g, '\n').split(/^\x60{3}.*$/m);
  for (let position = 0; position < sections.length; position++) {
    const section = sections[position];
    if (position % 2 === 1) {
      const code = element('pre');
      code.append(element('code', '', section.replace(/^\n|\n$/g, '')));
      body.append(code);
      continue;
    }
    let block;
    for (const line of section.split('\n')) {
      const heading = /^#{1,6}\s+(.+)$/.exec(line);
      const item = /^(\s*[-*]|\s*\d+\.)\s+(.+)$/.exec(line);
      if (!line.trim()) { block = null; continue; }
      if (heading) {
        const title = element('h3');
        inlineText(title, heading[1]);
        body.append(title);
        block = null;
      } else if (item) {
        const tag = item[1].trim().endsWith('.') ? 'OL' : 'UL';
        if (block?.tagName !== tag) {
          block = element(tag);
          body.append(block);
        }
        const row = element('li');
        inlineText(row, item[2]);
        block.append(row);
      } else {
        if (block?.tagName !== 'P') {
          block = element('p');
          body.append(block);
        } else {
          block.append('\n');
        }
        inlineText(block, line);
      }
    }
  }
}

function updateAnswer(answer) {
  const card = cards.get(answer);
  if (!card) return;
  const { body, copy } = card;
  copy.hidden = !answer.text;
  body.replaceChildren();
  body.className = 'answer-body';
  if (answer.state === 'waiting') {
    body.classList.add('wait');
    body.textContent = answer.text || 'Aguardando resposta…';
    return;
  }
  if (answer.text) formatAnswer(body, answer.text);
  if (answer.state === 'error' || answer.state === 'stopped') {
    const error = element('div', 'failure', answer.error);
    body.append(error);
    if (answer.state === 'error' && /instale|entre|login|autenti/i.test(answer.error)) {
      const setup = element('button', 'quiet-button', 'Abrir conexões');
      setup.type = 'button';
      setup.addEventListener('click', showConnections);
      error.append(setup);
    }
  }
}

async function call(path, data, signal) {
  return fetch(path, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
  });
}

async function answerFrom(thread, turn, answer, signal) {
  try {
    const response = await call('/api/chat', {
      id: answer.id, prompt: turn.prompt, session: thread.sessions[answer.id],
    }, signal);
    if (!response.ok) throw new Error((await response.json()).error);
    let buffer = '';
    const stream = response.body.pipeThrough(new TextDecoderStream());
    for await (const chunk of stream) {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'delta') answer.text += event.text;
        if (event.type === 'done') {
          answer.text = event.text;
          answer.state = 'done';
          answer.usage = event.usage;
          answer.durationMs = event.durationMs;
          if (event.session) thread.sessions[answer.id] = event.session;
        }
      }
      const atEnd = nearBottom();
      updateAnswer(answer);
      if (active === thread && atEnd) scrollToEnd();
    }
    if (answer.state !== 'done') throw new Error('A conexão foi interrompida.');
  } catch (error) {
    if (answer.state !== 'done') {
      answer.state = signal.aborted ? 'stopped' : 'error';
      answer.error = signal.aborted ? 'Resposta interrompida.' : error.message || 'Erro ao conversar com o cliente.';
    }
  } finally {
    updateAnswer(answer);
    terminal?.refresh();
    save();
  }
}

function sendMessage(event) {
  event.preventDefault();
  const prompt = promptBox.value.trim();
  if (desktop && prompt.startsWith('/') && !prompt.startsWith('//')) {
    runTerminalCommand(prompt);
    return;
  }
  dispatchPrompt(desktop && prompt.startsWith('//') ? prompt.slice(1) : prompt);
}

async function dispatchPrompt(prompt) {
  if (!prompt || ongoing) return;
  const ids = comparing ? Object.keys(providers) : [selected];
  if (!active) {
    const title = prompt.replace(/\s+/g, ' ');
    active = { id: crypto.randomUUID(), updated: Date.now(),
      title: title.length > 48 ? title.slice(0, 47) + '…' : title, turns: [], sessions: {} };
    chats.unshift(active);
  }
  const thread = active;
  const turn = { id: crypto.randomUUID(), created: Date.now(), updated: Date.now(),
    prompt, answers: ids.map((id) => ({ id, text: '', state: 'waiting' })) };
  thread.turns.push(turn);
  promptBox.value = '';
  ongoing = new AbortController();
  save();
  renderHistory();
  renderTimeline();
  renderComposer();
  promptBox.focus();
  await Promise.all(turn.answers.map((answer) => answerFrom(thread, turn, answer, ongoing.signal)));
  ongoing = null;
  thread.updated = turn.updated = Date.now();
  save();
  publishWorkspace({ chat: thread });
  renderComposer();
}

function setProvider(target) {
  if (target !== 'all' && !Object.hasOwn(providers, target)) return;
  comparing = target === 'all';
  if (!comparing) selected = target;
  renderComposer();
}

function activateShortcut(panel) {
  if (panel.action === 'new') {
    switchThread(null);
  } else if (panel.action === 'compare') {
    comparing = !comparing;
    renderComposer();
    promptBox.focus();
  } else {
    if (panel.action === 'send' && ongoing) {
      notify('Aguarde a resposta atual ou interrompa o envio.');
      return;
    }
    setProvider(panel.target);
    promptBox.value = panel.prompt || '';
    renderComposer();
    promptBox.focus();
    if (panel.action === 'send') dispatchPrompt(promptBox.value);
  }
}

function runTerminalCommand(command) {
  const [verb, argument] = command.toLowerCase().split(/\s+/);
  const aliases = { chatgpt: 'codex', codex: 'codex', claude: 'claude', gemini: 'gemini' };
  promptBox.value = '';
  if (verb === '/ajuda') terminal.showHelp();
  else if (verb === '/nova') switchThread(null);
  else if (verb === '/comparar') {
    comparing = !comparing;
    terminal.write(command, comparing ? 'Comparação ativada.' : 'Comparação desativada.');
  } else if (verb === '/parar') {
    if (ongoing) ongoing.abort();
    else terminal.write(command, 'Nenhuma resposta em andamento.');
  } else if (verb === '/ia') {
    if (Object.hasOwn(aliases, argument)) {
      setProvider(aliases[argument]);
      terminal.write(command, providers[selected].name + ' selecionado.');
    } else terminal.write(command, 'Use /ia chatgpt, /ia claude ou /ia gemini.');
  } else terminal.write(command, 'Comando desconhecido. Digite /ajuda para ver as opções.');
  renderComposer();
  promptBox.focus();
}

function getMetricAnswers(scope) {
  if (scope === 'latest') return active?.turns.at(-1)?.answers || [];
  const threads = scope === 'history' ? chats : active ? [active] : [];
  return threads.flatMap((thread) => thread.turns.flatMap((turn) => turn.answers));
}

function renderConnections(summaries) {
  const list = byId('provider-list');
  list.replaceChildren();
  for (const provider of summaries) {
    const row = element('section', 'provider-row');
    const info = element('div');
    const title = element('h3');
    title.append(icon(provider.id), provider.name);
    info.append(title, element('p', '', provider.client + ' · ' + statusLabels[provider.status]));
    const actions = element('div', 'provider-actions');
    const install = element('a', 'quiet-button', 'Instalar ↗');
    install.href = provider.install;
    install.target = '_blank';
    install.rel = 'noreferrer';
    actions.append(install);
    if (provider.status !== 'missing') {
      const login = element('button', 'quiet-button', provider.status === 'connected' ? 'Abrir login' : 'Entrar');
      login.type = 'button';
      login.addEventListener('click', async () => {
        login.disabled = true;
        try {
          const response = await call('/api/login', { id: provider.id });
          if (!response.ok) throw new Error((await response.json()).error);
          byId('connection-note').textContent = 'Conclua o login no terminal e clique em Atualizar status.';
        } catch {
          byId('connection-note').textContent = 'Abra um terminal e execute: ' + provider.loginCommand;
        } finally {
          login.disabled = false;
        }
      });
      actions.append(login);
    }
    row.append(info, actions);
    list.append(row);
  }
}

async function refreshConnections() {
  const refresh = byId('refresh');
  if (refresh.disabled) return;
  refresh.disabled = true;
  refresh.textContent = 'Consultando…';
  try {
    const response = await fetch('/api/providers');
    if (!response.ok) throw new Error('Status indisponível.');
    const summaries = await response.json();
    const available = summaries.filter((provider) => provider.status !== 'missing').length;
    byId('connection-count').textContent = available + '/' + summaries.length;
    byId('open-connections').title = available + ' clientes oficiais encontrados';
    byId('connection-led').classList.toggle('online', summaries.some((provider) => provider.status === 'connected'));
    renderConnections(summaries);
  } catch {
    byId('connection-count').textContent = '–';
    byId('connection-note').textContent = 'O servidor local está indisponível. Abra o Ponto IA novamente.';
  } finally {
    refresh.disabled = false;
    refresh.textContent = 'Atualizar status';
  }
}

function showConnections() {
  if (!connections.open) connections.showModal();
  refreshConnections();
}

for (const button of document.querySelectorAll('.new-chat')) {
  button.addEventListener('click', () => switchThread(null));
}
for (const chip of document.querySelectorAll('.provider-chip')) {
  chip.addEventListener('click', () => {
    selected = chip.dataset.id;
    comparing = false;
    renderComposer();
    promptBox.focus();
  });
}
byId('compare').addEventListener('click', () => {
  comparing = !comparing;
  renderComposer();
  promptBox.focus();
});
byId('suggestions').addEventListener('click', (event) => {
  const button = event.target.closest('button[data-prompt]');
  if (!button) return;
  promptBox.value = button.dataset.prompt;
  renderComposer();
  promptBox.focus();
  promptBox.setSelectionRange(promptBox.value.length, promptBox.value.length);
});
byId('composer').addEventListener('submit', sendMessage);
promptBox.addEventListener('input', renderComposer);
promptBox.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    if (!byId('send').disabled || (desktop && promptBox.value.trim().startsWith('/'))) {
      byId('composer').requestSubmit();
    }
  }
});
byId('stop').addEventListener('click', () => ongoing?.abort());
byId('open-connections').addEventListener('click', showConnections);
byId('open-window').addEventListener('click', async (event) => {
  const button = event.currentTarget;
  button.disabled = true;
  try {
    const legacyLayout = localStorage.getItem('ponto-ia-terminal-v1');
    if (legacyLayout && !initialWorkspace.layouts.browser) {
      try {
        const layout = JSON.parse(legacyLayout);
        if (Array.isArray(layout?.panels)) publishWorkspace({ layout, surface: 'browser' });
      } catch { /* Ignore an invalid local layout from an earlier release. */ }
    }
    await workspaceWrites;
    const response = await call('/api/desktop', { active: active?.id });
    if (!response.ok) throw new Error((await response.json()).error);
    notify('Ponto IA aberto em uma janela própria.');
  } catch (error) {
    notify(error.message);
  } finally {
    button.disabled = false;
  }
});
byId('refresh').addEventListener('click', refreshConnections);
byId('show-history').addEventListener('click', () => historyPanel.showModal());
for (const dialog of [connections, historyPanel]) {
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });
}

if (desktop) {
  terminal = initTerminal({
    getAnswers: getMetricAnswers,
    activate: activateShortcut,
    notify,
    layouts: initialWorkspace.layouts,
    saveLayout(layout) { publishWorkspace({ layout, surface: 'desktop' }); },
  });
}
save();
for (const thread of cached) {
  if (!initialWorkspace.chats.some((chat) => chat.id === thread.id && chat.updated >= thread.updated)) {
    publishWorkspace({ chat: thread });
  }
}
window.addEventListener('focus', refreshHistory);
byId('terminal-help').addEventListener('click', () => terminal.showHelp());
renderHistory();
renderTimeline();
renderComposer();
refreshConnections();
