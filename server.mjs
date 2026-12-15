import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir, userInfo } from 'node:os';
import { providers, findClient, describeClient, openLogin, runClient, isSession, googleSettings } from './providers.mjs';
import { shellOptions, shellRoute, closeShells } from './shell.mjs';
import { openWorkspace } from './workspace.mjs';

const windows = process.platform === 'win32';
const host = '127.0.0.1';
const configuredPort = process.env.PONTO_IA_PORT;
let port = Number(configuredPort || 4673);
let address = `http://${host}:${port}`;
const dataDir = process.env.PONTO_IA_DATA_DIR || join(process.env.LOCALAPPDATA ||
  join(homedir(), windows ? 'AppData/Local' : '.local/share'), 'PontoIA');
const cwd = join(dataDir, 'conversas');
const settingsFile = join(dataDir, 'antigravity-chat.json');
const identity = createHash('sha256').update(userInfo().username + '\0' + dataDir).digest('hex').slice(0, 24);
const managedDesktop = process.argv.includes('--managed-desktop');
const serverInfo = { app: 'ponto-ia', version: 'desktop-1', instance: identity };
await mkdir(cwd, { recursive: true });
await writeFile(settingsFile, googleSettings, 'utf8');
const workspace = await openWorkspace(join(dataDir, 'workspace.json'));

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/desktop', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/terminal.css', ['terminal.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/history.mjs', ['history.mjs', 'text/javascript; charset=utf-8']],
  ['/terminal.js', ['terminal.js', 'text/javascript; charset=utf-8']],
  ['/shell-view.js', ['shell-view.js', 'text/javascript; charset=utf-8']],
  ['/vendor/xterm.css', ['vendor/xterm/xterm.css', 'text/css; charset=utf-8']],
  ['/vendor/xterm.mjs', ['vendor/xterm/xterm.mjs', 'text/javascript; charset=utf-8']],
  ['/vendor/addon-fit.mjs', ['vendor/xterm/addon-fit.mjs', 'text/javascript; charset=utf-8']],
]);
const shellActions = new Map(['start', 'input', 'resize', 'native'].map((action) => ['/api/shell/' + action, action]));
const controls = new Set();
const locks = new Set();

function json(response, status, data) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

async function readJson(request, limit = 64_000) {
  if (!request.headers['content-type']?.startsWith('application/json')) {
    throw new Error('Formato do pedido inválido.');
  }
  const chunks = [];
  let length = 0;
  for await (const chunk of request) {
    length += chunk.length;
    if (length <= limit) chunks.push(chunk);
  }
  if (length > limit) throw new Error('A mensagem excede o limite de tamanho.');
  try {
    const data = JSON.parse(Buffer.concat(chunks));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* The same message covers malformed JSON and non-object JSON. */ }
  throw new Error('Pedido inválido.');
}

async function route(request, response) {
  response.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Referrer-Policy', 'no-referrer');
  response.setHeader('Cache-Control', 'no-store');
  if (request.headers.host !== `${host}:${port}`) {
    return json(response, 403, { error: 'Endereço local inválido.' });
  }

  const path = request.url;
  if (request.method === 'GET') {
    if (path === '/api/health') return json(response, 200, serverInfo);
    if (path === '/api/shells') return json(response, 200, shellOptions());
    if (path === '/api/workspace') return json(response, 200, workspace.read());
    if (path === '/api/providers') {
      const summaries = await Promise.all(Object.entries(providers).map(async ([id, provider]) => ({
        id, name: provider.name, client: provider.client, install: provider.install,
        website: provider.website, loginCommand: [provider.binary, ...provider.login].join(' '),
        status: await describeClient(id, findClient(id), cwd),
      })));
      return json(response, 200, summaries);
    }
    if (!assets.has(path)) return json(response, 404, { error: 'Página indisponível.' });
    const [name, type] = assets.get(path);
    const contents = await readFile(fileURLToPath(new URL(name, import.meta.url)));
    response.writeHead(200, { 'Content-Type': type });
    return response.end(contents);
  }

  if (request.method !== 'POST' || request.headers.origin !== address) {
    return json(response, 403, { error: 'Pedido bloqueado. Abra a interface no endereço local.' });
  }
  if (!['/api/login', '/api/chat', '/api/desktop', '/api/workspace'].includes(path) && !shellActions.has(path)) {
    return json(response, 404, { error: 'Ação indisponível.' });
  }
  let data;
  try { data = await readJson(request, path === '/api/workspace' ? 8_000_000 : undefined); } catch (error) {
    return json(response, 400, { error: error.message });
  }
  if (path === '/api/workspace') {
    await workspace.update(data);
    return json(response, 200, { saved: true });
  }
  if (path === '/api/desktop') {
    if (!windows) return json(response, 503, { error: 'A janela própria está disponível no Windows.' });
    try {
      await openDesktop(isSession(data.active) ? data.active : '');
      return json(response, 200, { opened: true });
    } catch {
      return json(response, 503, { error: 'O Windows não iniciou o aplicativo. Confira se todos os arquivos do ZIP foram extraídos.' });
    }
  }
  if (shellActions.has(path)) {
    return shellRoute(shellActions.get(path), data, response, (status, result) => json(response, status, result));
  }
  const { id, session, prompt } = data;
  if (typeof id !== 'string' || !Object.hasOwn(providers, id)) {
    return json(response, 400, { error: 'Selecione uma IA válida.' });
  }
  const command = findClient(id);
  if (!command) {
    return json(response, 503, { error: `Instale o ${providers[id].client} em Conexões para conversar aqui.` });
  }
  if (path === '/api/login') {
    await openLogin(id, command, cwd);
    return json(response, 200, { opened: true });
  }
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 12_000 ||
      prompt.includes('\u0000') || (session != null && !isSession(session))) {
    return json(response, 400, { error: 'Envie uma mensagem de até 12 mil caracteres em uma conversa válida.' });
  }
  const lock = `${id}:${session || 'new'}`;
  if (locks.has(lock) || locks.size >= 9) {
    return json(response, 409, { error: 'Já há um pedido em andamento. Aguarde ou interrompa a resposta.' });
  }

  const controller = new AbortController();
  const send = (event) => {
    if (!response.destroyed && !response.writableEnded) response.write(JSON.stringify(event) + '\n');
  };
  controls.add(controller);
  locks.add(lock);
  const timer = setTimeout(() => controller.abort(new Error('O cliente demorou mais de cinco minutos. Tente novamente.')), 310_000);
  response.once('close', () => controller.abort());
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
  response.flushHeaders();
  try {
    await runClient({ id, command, cwd, settingsFile, prompt, session, signal: controller.signal, send });
  } catch (error) {
    send({ type: 'error', message: error.message || 'A conexão foi interrompida.' });
  } finally {
    clearTimeout(timer);
    controls.delete(controller);
    locks.delete(lock);
    response.end();
  }
}

const server = createServer((request, response) => {
  route(request, response).catch(() => {
    if (!response.headersSent) json(response, 500, { error: 'O Ponto IA não conseguiu completar a ação.' });
    else response.end();
  });
});

function openBrowser() {
  if (!windows) return;
  const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'rundll32.exe');
  const child = spawn(shell, ['url.dll,FileProtocolHandler', address], { windowsHide: true, stdio: 'ignore' });
  child.on('error', () => {});
}

async function openDesktop(active) {
  const executable = fileURLToPath(new URL('./Ponto%20IA.exe', import.meta.url));
  const child = spawn(executable, [address + '/desktop' + (active ? '#' + active : '')], {
    env: { ...process.env, PONTO_IA_DATA_DIR: dataDir }, detached: true, stdio: 'ignore',
  });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
}

server.on('error', async (error) => {
  if (error.code === 'EADDRINUSE') {
    const health = await fetch(address + '/api/health', { signal: AbortSignal.timeout(1500) })
      .then((result) => result.json()).catch(() => null);
    if (health?.app === serverInfo.app && health?.version === serverInfo.version &&
        health?.instance === serverInfo.instance) {
      console.log('O Ponto IA já está aberto em ' + address);
      if (managedDesktop) console.log('PONTO_IA_URL=' + address);
      if (process.argv.includes('--open')) openBrowser();
      return;
    }
    if (!configuredPort && port < 4683) {
      port++;
      address = `http://${host}:${port}`;
      server.listen(port, host);
      return;
    }
  }
  console.error('Não foi possível iniciar o Ponto IA em ' + address + ' (' + error.code + ').');
  process.exitCode = 1;
});

function announce() {
  console.log('Ponto IA aberto em ' + address);
  if (managedDesktop) {
    console.log('PONTO_IA_URL=' + address);
    process.stdin.on('end', stop);
    process.stdin.resume();
  }
  console.log('Mantenha esta janela aberta enquanto estiver usando a central.');
  if (process.argv.includes('--open')) openBrowser();
}
server.on('listening', announce);
server.listen(port, host);

function stop() {
  for (const controller of controls) controller.abort();
  closeShells();
  server.close();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
