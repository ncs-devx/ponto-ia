import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { lstatSync, statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

const require = createRequire(import.meta.url);
const exec = promisify(execFile);
const windows = process.platform === 'win32';
const system = process.env.SystemRoot || 'C:\\Windows';
const powerShell = join(system, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const sessions = new Map();
const shellDirectory = process.env.PONTO_IA_SHELL_DIR || homedir();
let pty;
if (windows) {
  try { pty = require('./vendor/node-pty/lib/index.js'); } catch { /* Native window fallback. */ }
}

function isFile(file) {
  try { return isAbsolute(file) && statSync(file).isFile(); } catch { return false; }
}

function executableSearchPath() {
  return (process.env.PATH || '').split(delimiter).map((value) => value.replace(/^"|"$/g, ''));
}

function findWindowsTerminal() {
  const aliasFolder = process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Microsoft', 'WindowsApps');
  return [aliasFolder, ...executableSearchPath()].filter(Boolean).map((folder) => join(folder, 'wt.exe'))
    .find((file) => {
      if (!isAbsolute(file)) return false;
      try {
        // Windows Store command aliases can be reparse points.
        const entry = lstatSync(file);
        return entry.isFile() || entry.isSymbolicLink();
      } catch { return false; }
    });
}

function shells() {
  if (!windows) return [];
  const programFolders = [
    process.env.ProgramW6432, process.env.ProgramFiles, process.env['ProgramFiles(x86)'],
    process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs'),
  ].filter(Boolean);
  const gitPaths = executableSearchPath().filter((folder) => isFile(join(folder, 'git.exe')))
    .map((folder) => join(dirname(folder), 'bin', 'bash.exe'));
  const bash = [process.env.PONTO_GIT_BASH, ...programFolders.map((folder) => join(folder, 'Git', 'bin', 'bash.exe')),
    ...gitPaths].find(isFile);
  const list = [];
  if (bash) {
    const launcher = join(dirname(dirname(bash)), 'git-bash.exe');
    list.push({ id: 'bash', name: 'Git Bash', file: bash, args: ['--login', '-i'],
      native: isFile(launcher) ? launcher : bash, nativeArgs: isFile(launcher) ? ['--cd-to-home'] : ['--login', '-i'] });
  }
  if (isFile(powerShell)) {
    list.push({ id: 'powershell', name: 'PowerShell', file: powerShell, args: ['-NoLogo', '-NoProfile'],
      native: powerShell, nativeArgs: [] });
  }
  return list;
}

export function shellOptions() {
  return shells().map(({ id, name }) => ({ id, name, embedded: Boolean(pty) }));
}

function dimensions(data) {
  return Number.isInteger(data.cols) && Number.isInteger(data.rows) &&
    data.cols >= 2 && data.cols <= 400 && data.rows >= 2 && data.rows <= 200;
}

function terminalEnv(shell, embedded = true) {
  const env = { ...process.env };
  if (embedded) {
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';
  }
  if (shell.id === 'bash') {
    env.MSYSTEM = 'MINGW64';
    env.CHERE_INVOKING = '1';
  } else {
    const modules = Object.keys(env).find((key) => key.toLowerCase() === 'psmodulepath');
    if (modules) {
      env[modules] = env[modules].split(delimiter)
        .filter((path) => !path.toLowerCase().includes('openai.codexprimaryruntime')).join(delimiter);
    }
  }
  return env;
}

async function launchWindow(file, argumentsText, env, checkExit = false) {
  const quote = (text) => "'" + text.replaceAll("'", "''") + "'";
  const args = argumentsText ? ' -ArgumentList ' + quote(argumentsText) : '';
  // Start-Process allocates a real Windows console for PowerShell. A detached
  // child with redirected stdin can exit immediately without a usable window.
  const script = "$ErrorActionPreference = 'Stop'\n$window = Start-Process -FilePath " +
    quote(file) + args + ' -WorkingDirectory ' + quote(shellDirectory) + ' -WindowStyle Normal -PassThru\n' +
    (checkExit ? "if ($window.WaitForExit(1000) -and $window.ExitCode -ne 0) { throw 'Windows Terminal launch failed.' }" : '');
  await exec(powerShell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { cwd: shellDirectory, env, timeout: 6000, windowsHide: true });
}

async function openNative(shell) {
  const env = terminalEnv(shell, false);
  const windowsTerminal = shell.id === 'powershell' ? findWindowsTerminal() : null;
  if (windowsTerminal) {
    try {
      await launchWindow(windowsTerminal, '-w new new-tab -p "Windows PowerShell"', env, true);
      return;
    } catch { /* Use the default console host if the Windows Terminal alias or profile fails. */ }
  }
  await launchWindow(shell.native, shell.nativeArgs.join(' '), env);
}

function startShell(shell, { rows, cols }, response) {
  const terminal = pty.spawn(shell.file, shell.args, {
    name: 'xterm-256color', cols, rows, cwd: shellDirectory, env: terminalEnv(shell),
    useConpty: true, useConptyDll: true,
  });
  const id = randomUUID();
  let closed = false;
  let paused = false;
  let dataListener;
  let exitListener;
  const send = (event) => !closed && !response.destroyed && response.write(JSON.stringify(event) + '\n');
  function close(kill) {
    if (closed) return;
    closed = true;
    sessions.delete(id);
    dataListener?.dispose();
    exitListener?.dispose();
    if (paused) terminal.resume();
    if (kill) {
      try { terminal.kill(); } catch { /* The shell may already have exited. */ }
    }
    if (!response.destroyed) response.end();
  }
  sessions.set(id, { terminal, close });
  response.once('close', () => close(true));
  response.on('drain', () => {
    if (!closed && paused) {
      paused = false;
      terminal.resume();
    }
  });
  response.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8' });
  send({ type: 'open', id, shell: shell.name });
  dataListener = terminal.onData((text) => {
    if (!send({ type: 'data', text }) && !closed && !paused) {
      paused = true;
      terminal.pause();
    }
  });
  exitListener = terminal.onExit(({ exitCode }) => {
    send({ type: 'exit', code: exitCode });
    close(false);
  });
}

export async function shellRoute(action, data, response, reply) {
  if (action === 'start' || action === 'native') {
    const shell = shells().find(({ id }) => id === data.shell);
    if (!shell) return reply(404, { error: 'Esse shell não está instalado neste computador.' });
    if (action === 'native') {
      try {
        await openNative(shell);
        return reply(200, { opened: true });
      } catch {
        return reply(500, { error: 'O Windows não conseguiu abrir o shell em outra janela.' });
      }
    }
    if (!pty) return reply(503, { error: 'O shell embutido está indisponível. Você pode abrir uma janela separada.' });
    if (!dimensions(data)) return reply(400, { error: 'Tamanho de terminal inválido.' });
    if (sessions.size >= 4) return reply(409, { error: 'Feche outro terminal antes de iniciar mais uma sessão.' });
    try {
      return startShell(shell, data, response);
    } catch {
      return reply(500, { error: 'O Windows não conseguiu iniciar o shell embutido.' });
    }
  }

  const session = typeof data.id === 'string' ? sessions.get(data.id) : null;
  if (!session) return reply(404, { error: 'A sessão do shell foi encerrada.' });
  if (action === 'input' && typeof data.text === 'string' && data.text.length <= 8000) {
    session.terminal.write(data.text);
    return reply(200, { ok: true });
  }
  if (action === 'resize' && dimensions(data)) {
    session.terminal.resize(data.cols, data.rows);
    return reply(200, { ok: true });
  }
  return reply(400, { error: 'Interação de terminal inválida.' });
}

export function closeShells() {
  for (const session of sessions.values()) session.close(true);
}
