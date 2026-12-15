function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function action(text, handler) {
  const button = element('button', 'outline', text);
  button.type = 'button';
  button.addEventListener('click', handler);
  return button;
}

function request(operation, body, signal) {
  return fetch('/api/shell/' + operation, {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

async function check(response) {
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  throw new Error(data?.error || 'A sessão do terminal local está indisponível.');
}

export async function openNativeShell(shell) {
  await check(await request('native', { shell }));
}

export function makeShellView(preferredShell = '') {
  const shellPreference = preferredShell ? 'ponto-ia-shell-desktop' : 'ponto-ia-shell';
  const root = element('section', 'shell-view');
  root.hidden = true;
  root.setAttribute('aria-label', 'Shell local');
  const bar = element('div', 'shell-toolbar');
  const picker = element('select', 'shell-picker');
  picker.setAttribute('aria-label', 'Shell');
  const status = element('span', 'shell-status', 'Carregando shells…');
  status.setAttribute('role', 'status');
  const display = element('div', 'shell-display');
  const start = action('Abrir shell', () => {
    stopSession();
    run();
  });
  const stop = action('Encerrar', () => stopSession('Sessão encerrada.'));
  const native = action('Janela separada', async () => {
    native.disabled = true;
    try {
      await openNativeShell(picker.value);
      status.textContent = 'Shell aberto em uma janela do Windows.';
    } catch (error) { status.textContent = error.message; }
    finally { native.disabled = !picker.value; }
  });
  bar.append(picker, start, stop, native, status);
  root.append(bar, display);
  let choices;
  let renderer;
  let fit;
  let loadingOptions;
  let palette;
  let font;
  let frame;
  let session;
  start.disabled = native.disabled = true;
  stop.hidden = true;

  async function loadOptions() {
    if (choices) return choices;
    if (!loadingOptions) {
      loadingOptions = fetch('/api/shells').then(check).then((response) => response.json())
        .then((list) => {
          let preferred = preferredShell;
          try { preferred = localStorage.getItem(shellPreference) || preferredShell; } catch { /* Browser storage is optional. */ }
          for (const shell of list) {
            const option = element('option', '', shell.name);
            option.value = shell.id;
            picker.append(option);
          }
          if (list.some((shell) => shell.id === preferred)) picker.value = preferred;
          native.disabled = !list.length;
          choices = list;
          return list;
        }).finally(() => { loadingOptions = null; });
    }
    return loadingOptions;
  }

  function setTheme(colors, size) {
    palette = colors;
    font = size;
    if (!renderer) return;
    renderer.options.theme = {
      background: colors.background,
      foreground: colors.text,
      cursor: colors.accent,
      cursorAccent: colors.background,
      selectionBackground: colors.accent + '50',
    };
    renderer.options.fontSize = size;
    scheduleFit();
  }

  function enqueue(target, path, body) {
    if (!target.id || session !== target) return;
    target.pending = target.pending.then(async () => {
      if (session !== target) return;
      await check(await request(path, { id: target.id, ...body }, target.abort.signal));
    }).catch((error) => {
      if (session === target && !target.abort.signal.aborted) status.textContent = error.message;
    });
  }

  function sendInput(text) {
    const target = session;
    if (!target?.id) return;
    if (text.length <= 4000) {
      enqueue(target, 'input', { text });
      return;
    }
    const characters = Array.from(text);
    for (let start = 0; start < characters.length; start += 2000) {
      enqueue(target, 'input', { text: characters.slice(start, start + 2000).join('') });
    }
  }

  async function ensureRenderer() {
    if (renderer) return;
    const [{ Terminal }, { FitAddon }] = await Promise.all([
      import('/vendor/xterm.mjs'), import('/vendor/addon-fit.mjs'),
    ]);
    if (renderer) return;
    renderer = new Terminal({
      fontFamily: '"Cascadia Mono", Consolas, monospace', fontSize: font || 14, scrollback: 3500,
      cursorBlink: true, disableStdin: true, allowTransparency: false,
    });
    fit = new FitAddon();
    renderer.loadAddon(fit);
    renderer.open(display);
    renderer.onData(sendInput);
    if (palette) setTheme(palette, font);
  }

  function geometry() {
    if (display.clientWidth && display.clientHeight) fit.fit();
    const cols = Math.max(2, Math.min(400, renderer.cols));
    const rows = Math.max(2, Math.min(200, renderer.rows));
    if (cols !== renderer.cols || rows !== renderer.rows) renderer.resize(cols, rows);
    return { cols, rows };
  }

  function scheduleFit() {
    if (!renderer || !display.clientWidth || !display.clientHeight) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      if (!display.clientWidth || !display.clientHeight) return;
      const size = geometry();
      if (session?.id && (session.size.cols !== size.cols || session.size.rows !== size.rows)) {
        session.size = size;
        enqueue(session, 'resize', size);
      }
    });
  }

  function updateControls() {
    start.disabled = !picker.value || !choices?.length;
    start.textContent = session ? 'Reiniciar' : 'Abrir shell';
    stop.hidden = !session;
    if (renderer) renderer.options.disableStdin = !session?.id;
  }

  function stopSession(message) {
    const active = session;
    session = null;
    active?.abort.abort();
    updateControls();
    if (message) status.textContent = message;
  }

  async function stream(target, response) {
    let buffer = '';
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      if (session !== target) return;
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) {
        if (!line) continue;
        const event = JSON.parse(line);
        switch (event.type) {
          case 'open':
            target.id = event.id;
            status.textContent = event.shell + ' em execução';
            updateControls();
            scheduleFit();
            if (!root.hidden && display.getClientRects().length) renderer.focus();
            break;
          case 'data':
            renderer.write(event.text);
            break;
          case 'exit':
            status.textContent = 'Sessão encerrada (código ' + event.code + ').';
            return;
        }
      }
    }
    status.textContent = 'A conexão com o shell foi encerrada.';
  }

  async function run() {
    if (session) return;
    const target = { abort: new AbortController(), id: null, pending: Promise.resolve() };
    session = target;
    updateControls();
    status.textContent = 'Abrindo o shell…';
    try {
      const list = await loadOptions();
      if (target !== session) return;
      const shell = list.find(({ id }) => id === picker.value);
      if (!shell) throw new Error('Nenhum shell compatível foi encontrado neste computador.');
      if (!shell.embedded) throw new Error('Use Janela separada para abrir o shell no Windows.');
      try { localStorage.setItem(shellPreference, shell.id); } catch { /* Browser storage is optional. */ }
      await ensureRenderer();
      if (target !== session) return;
      renderer.reset();
      renderer.clear();
      target.size = geometry();
      const response = await check(await request('start', { shell: shell.id, ...target.size }, target.abort.signal));
      await stream(target, response);
    } catch (error) {
      if (target === session) status.textContent = error.message || 'Não foi possível abrir o shell.';
    } finally {
      if (target === session) {
        session = null;
        updateControls();
      }
    }
  }

  picker.addEventListener('change', () => {
    if (session?.id) status.textContent = 'Use Reiniciar para abrir o shell selecionado.';
  });
  new ResizeObserver(scheduleFit).observe(display);
  return {
    root,
    setTheme,
    show() {
      root.hidden = false;
      if (!session) run();
      else {
        scheduleFit();
        if (session.id) renderer?.focus();
      }
    },
    focus() {
      if (session?.id) renderer?.focus();
    },
  };
}
