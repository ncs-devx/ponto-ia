import { spawn, execFile } from 'node:child_process';
import { accessSync, constants, statSync } from 'node:fs';
import { join, delimiter, isAbsolute } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const windows = process.platform === 'win32';
const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local');
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const googleSettings = JSON.stringify({
  modelProvider: '',
  disableSlashCommands: true,
  permissions: {
    deny: ['command(*)', 'read_file(*)', 'write_file(*)', 'read_url(*)',
      'execute_url(*)', 'download_url(*)', 'mcp(*)'],
  },
});

export const providers = {
  codex: {
    name: 'ChatGPT',
    client: 'Codex CLI',
    binary: 'codex',
    install: 'https://learn.chatgpt.com/docs/codex/cli',
    website: 'https://chatgpt.com/',
    login: ['login'],
    paths: [join(local, 'Programs', 'OpenAI', 'Codex', 'bin', 'codex.exe')],
    args(session) {
      const base = ['--no-daemon', '--ask-for-approval', 'never',
        '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'hooks',
        '-c', 'web_search="disabled"', 'exec', '--ignore-user-config',
        '--sandbox', 'read-only', '--skip-git-repo-check', '--json'];
      return session ? [...base, 'resume', session, '-'] : [...base, '-'];
    },
    input: (prompt) => prompt,
    read(event, output) {
      if (event.type === 'thread.started') output.session = event.thread_id;
      if (event.type === 'item.completed' && event.item?.type === 'agent_message') {
        output.add(event.item.text, output.text ? '\n\n' : '');
      }
      if (event.type === 'turn.completed') {
        output.finished = true;
        output.usage = usageValues(event.usage, 'cached_input_tokens', 'reasoning_output_tokens');
      }
      if (event.type === 'turn.failed') output.error = event.error?.message || 'O Codex interrompeu a resposta.';
      if (event.type === 'error') output.diagnostic = event.message;
    },
  },
  claude: {
    name: 'Claude',
    client: 'Claude Code',
    binary: 'claude',
    install: 'https://code.claude.com/docs/en/setup#install-on-native-windows',
    website: 'https://claude.ai/',
    login: ['auth', 'login'],
    paths: [join(homedir(), '.local', 'bin', 'claude.exe')],
    args(session) {
      const base = ['--safe-mode', '--print', '--verbose', '--output-format', 'stream-json',
        '--include-partial-messages', '--tools', '', '--strict-mcp-config', '--no-chrome',
        '--mcp-config', '{"mcpServers":{}}', '--disable-slash-commands'];
      return session ? [...base, '--resume', session] : base;
    },
    input: (prompt) => prompt,
    read(event, output) {
      if (event.type === 'system' && event.subtype === 'init') output.session = event.session_id;
      if (event.type === 'stream_event' && !event.parent_tool_use_id &&
          event.event?.type === 'content_block_delta' && event.event.delta?.type === 'text_delta') {
        output.add(event.event.delta.text);
      }
      if (event.type === 'result') {
        output.session = event.session_id || output.session;
        if (event.is_error) {
          output.error = event.errors?.join('\n') || event.result || 'O Claude Code interrompeu a resposta.';
        } else {
          output.usage = usageValues(event.usage, 'cache_read_input_tokens');
          if (Number.isFinite(output.usage.input)) {
            output.usage.input += (output.usage.cache || 0) + (event.usage?.cache_creation_input_tokens || 0);
          }
          output.finish(event.result);
        }
      }
    },
  },
  gemini: {
    name: 'Gemini',
    client: 'Antigravity CLI',
    binary: 'agy',
    install: 'https://antigravity.google/docs/getting-started/',
    website: 'https://gemini.google.com/',
    login: [],
    paths: [join(local, 'agy', 'bin', 'agy.exe')],
    args(session, prompt, settingsFile) {
      const base = ['--mode', 'plan', '--disable-slash-commands', '--settings', settingsFile,
        '--output-format', 'stream-json', '--print-timeout', '5m', `--print=${prompt}`];
      return session ? [...base, '--conversation', session] : base;
    },
    input: () => '',
    read(event, output, resumed) {
      if (event.event === 'init') output.session = event.conversation_id;
      if (event.event === 'step_update' && event.step_update?.step_type === 'agent_response') {
        output.add(event.step_update.text_delta);
      }
      if (event.event === 'step_update' && event.step_update?.state === 'DONE' && event.step_update.usage) {
        output.steps.set(event.step_update.step_index,
          usageValues(event.step_update.usage, 'cache_read_tokens', 'thinking_tokens'));
      }
      if (event.event === 'result') {
        const result = event.result || {};
        output.session = result.conversation_id || output.session;
        if (result.status === 'SUCCESS') {
          output.usage = resumed && result.num_turns > 1
            ? combineUsage(output.steps.values())
            : usageValues(result.usage, 'cache_read_tokens', 'thinking_tokens');
          output.finish(result.response);
        } else output.error = result.error?.message || result.error || 'O Antigravity interrompeu a resposta.';
      }
    },
  },
};

function usageValues(usage, cachedField, reasoningField) {
  const values = {
    input: usage?.input_tokens,
    output: usage?.output_tokens,
    cache: usage?.[cachedField],
    reasoning: usage?.[reasoningField],
  };
  return Object.fromEntries(Object.entries(values).filter(([, value]) => Number.isFinite(value) && value >= 0));
}

function combineUsage(steps) {
  const combined = {};
  for (const step of steps) {
    for (const [metric, value] of Object.entries(step)) {
      combined[metric] = (combined[metric] ?? 0) + value;
    }
  }
  return combined;
}

export function isSession(value) {
  return typeof value === 'string' && uuid.test(value);
}

function existing(file) {
  try {
    if (!isAbsolute(file) || !statSync(file).isFile()) return false;
    accessSync(file, windows ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

export function findClient(id) {
  const provider = providers[id];
  const custom = process.env[`PONTO_${id.toUpperCase()}_EXE`];
  const filename = provider.binary + (windows ? '.exe' : '');
  const pathEntries = (process.env.PATH || '').split(delimiter).map((path) => path.replace(/^"|"$/g, ''));
  const files = [custom, ...pathEntries.map((dir) => join(dir, filename)), ...provider.paths];
  const file = files.find((candidate) => candidate && existing(candidate));
  if (file) return { file, prefix: [] };

  if (windows && id === 'codex') {
    const npmDirectories = [...pathEntries, join(process.env.APPDATA || homedir(), 'npm')];
    const entry = npmDirectories.map((dir) => join(dir, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'))
      .find(existing);
    if (entry) return { file: process.execPath, prefix: [entry] };
  }
  return null;
}

function clientEnv() {
  const env = { ...process.env };
  const blocked = new Set([
    'OPENAI_API_KEY', 'CODEX_API_KEY', 'CODEX_INTERNAL_ORIGINATOR_OVERRIDE',
    'OPENAI_BASE_URL', 'CODEX_MANAGED_BY_NPM', 'CODEX_THREAD_ID',
    'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
    'CLAUDECODE', 'CLAUDE_CODE_SIMPLE', 'GEMINI_API_KEY', 'GOOGLE_API_KEY',
  ]);
  for (const key of Object.keys(env)) {
    if (blocked.has(key.toUpperCase())) delete env[key];
  }
  env.NO_COLOR = '1';
  return env;
}

export async function describeClient(id, command, cwd, signal) {
  if (!command) return 'missing';
  if (id === 'gemini') return 'available';
  const args = id === 'codex' ? ['login', 'status'] : ['--safe-mode', 'auth', 'status'];
  try {
    const { stdout, stderr } = await exec(command.file, [...command.prefix, ...args],
      { cwd, env: clientEnv(), signal, timeout: 9000, windowsHide: true });
    const subscribed = id === 'codex'
      ? /logged in using chatgpt/i.test(stdout + stderr)
      : (() => {
          const info = JSON.parse(stdout);
          return info.loggedIn === true && info.authMethod === 'claude.ai' &&
            !/console|api/i.test(info.billingType || '');
        })();
    return subscribed ? 'connected' : 'login';
  } catch (error) {
    if (error.code === 1) return 'login';
    return 'available';
  }
}

export async function openLogin(id, command, cwd) {
  if (!windows) throw new Error('Abra o cliente oficial no seu terminal para entrar.');
  const quote = (value) => "'" + value.replaceAll("'", "''") + "'";
  const args = [command.file, ...command.prefix, ...providers[id].login].map(quote);
  const script = '[Console]::Title = "Ponto IA - Login"; & ' + args.join(' ');
  const code = Buffer.from(script, 'utf16le').toString('base64');
  const shell = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const child = spawn(shell, ['-NoLogo', '-NoProfile', '-NoExit', '-EncodedCommand', code],
    { cwd, env: clientEnv(), detached: true, stdio: 'ignore' });
  await new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });
  child.unref();
}

function cleanError(value) {
  return String(value)
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\bBearer\s+[\w.\-]+/gi, 'Bearer [oculto]')
    .replace(/\b(?:sk-[\w-]{12,}|AIza[\w-]{20,})\b/g, '[oculto]')
    .trim().slice(-1600);
}

export async function runClient({ id, command, cwd, settingsFile, prompt, session, signal, send }) {
  const provider = providers[id];
  const auth = await describeClient(id, command, cwd, signal);
  if (auth === 'login') {
    throw new Error(`Entre com sua assinatura no ${provider.client} em Conexões e tente novamente.`);
  }
  signal.throwIfAborted();
  const started = performance.now();
  const child = spawn(command.file, [...command.prefix, ...provider.args(session, prompt, settingsFile)],
    { cwd, env: clientEnv(), signal, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const output = {
    text: '', session, finished: false, error: '', diagnostic: '', usage: {}, steps: new Map(),
    add(part, prefix = '') {
      if (typeof part !== 'string' || !part) return;
      this.text += prefix + part;
      send({ type: 'delta', text: prefix + part });
    },
    finish(final) {
      this.finished = true;
      if (typeof final === 'string') this.text = final;
    },
  };
  let diagnostics = '';
  let spawnError;
  child.on('error', (error) => { spawnError = error; });
  child.stdin.on('error', () => {}); // The client may exit before reading the prompt.
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => { diagnostics = (diagnostics + chunk).slice(-4000); });
  const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
  lines.on('line', (line) => {
    let event;
    try { event = JSON.parse(line); } catch { return; }
    if (event && typeof event === 'object') provider.read(event, output, Boolean(session));
  });
  child.stdin.end(provider.input(prompt));
  const code = await new Promise((resolve) => child.once('close', resolve));
  signal.throwIfAborted();
  const detail = cleanError(output.error || output.diagnostic || diagnostics);
  if (spawnError || code !== 0 || output.error || !output.finished || !output.text.trim()) {
    if (/authenticat|not logged|sign[ -]in|unauthorized/i.test(detail)) {
      throw new Error(`Entre em ${provider.client} com sua conta e tente novamente.`);
    }
    throw new Error(detail || `${provider.client} terminou sem uma resposta. Verifique o login e a versão do cliente.`);
  }
  send({
    type: 'done',
    text: output.text,
    session: isSession(output.session) ? output.session : null,
    usage: output.usage,
    durationMs: Math.round(performance.now() - started),
  });
}

export { googleSettings };
