import { makeShellView } from './shell-view.js';

const byId = (id) => document.getElementById(id);
const storage = 'ponto-ia-terminal-v1-desktop';
const themes = {
  console: { label: 'Console escuro', background: '#0c0c0c', panel: '#181818', text: '#e5e5e5', accent: '#e5e5e5' },
  phosphor: { label: 'Fósforo verde', background: '#101511', panel: '#1b251c', text: '#eef5ec', accent: '#c4f990' },
  amber: { label: 'Âmbar', background: '#19140d', panel: '#2b2115', text: '#fff2da', accent: '#ffc372' },
  ice: { label: 'Gelo', background: '#0d1521', panel: '#1a293d', text: '#e9f2ff', accent: '#9bd8ff' },
  graphite: { label: 'Grafite', background: '#141417', panel: '#24242a', text: '#f2f2f4', accent: '#d4b5ff' },
};
const metrics = {
  input: 'Entrada',
  output: 'Saída',
  cache: 'Cache lido',
  reasoning: 'Raciocínio',
  duration: 'Tempo médio',
  responses: 'Respostas',
};
const targets = { codex: 'ChatGPT', claude: 'Claude', gemini: 'Gemini' };
const scopes = { latest: 'Última pergunta', thread: 'Conversa atual', history: 'Todo o histórico' };
const actions = { prompt: 'Preencher prompt', send: 'Enviar prompt', compare: 'Alternar comparação', new: 'Nova conversa' };
const paletteLabels = { background: 'Fundo', panel: 'Painéis', text: 'Texto', accent: 'Destaque' };
const number = new Intl.NumberFormat('pt-BR');
const seconds = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, minimumFractionDigits: 1 });
const latestCounts = new Intl.NumberFormat('pt-BR', { notation: 'compact', maximumFractionDigits: 1 });

function defaultPanels() {
  return [
    { id: 'desktop-shell', type: 'shell', name: 'Terminal', box: { x: 0.9, y: 1.4, w: 61, h: 97.2 } },
    { id: 'terminal', type: 'terminal', name: 'Conversa IA', box: { x: 62.8, y: 1.4, w: 36.3, h: 55 } },
    { id: 'usage', type: 'metric', name: 'Uso da conversa', target: 'all', scope: 'thread',
      fields: ['input', 'output', 'cache', 'reasoning', 'duration', 'responses'],
      box: { x: 62.8, y: 58.1, w: 36.3, h: 29.8 } },
    { id: 'summary', type: 'button', name: 'Resumir um texto', action: 'prompt', target: 'current',
      prompt: 'Resuma o texto abaixo em até cinco tópicos e preserve as informações essenciais.\n\n',
      box: { x: 62.8, y: 89.6, w: 36.3, h: 9 } },
  ];
}

function load(layouts) {
  const defaults = { layoutVersion: 2, theme: 'console', palette: { ...themes.console }, font: 14, panels: defaultPanels() };
  try {
    const own = layouts.desktop || JSON.parse(localStorage.getItem(storage) || 'null');
    const saved = own || layouts.browser;
    if (!saved) return defaults;
    const palette = { ...defaults.palette };
    const hasCustomTheme = own?.layoutVersion === 2 || (own && own.theme !== 'phosphor');
    for (const key of Object.keys(paletteLabels)) {
      if (hasCustomTheme && /^#[0-9a-f]{6}$/i.test(own.palette?.[key])) palette[key] = own.palette[key];
    }
    let panels = Array.isArray(saved.panels) ? saved.panels.filter((panel) =>
      panel && ['terminal', 'shell', 'button', 'metric'].includes(panel.type) &&
        typeof panel.name === 'string' && ['x', 'y', 'w', 'h'].every((key) => Number.isFinite(panel.box?.[key]))) : [];
    if (saved.layoutVersion !== 2 || !panels.some((panel) => panel.type === 'shell')) {
      const defaultsById = new Map(defaults.panels.map((panel) => [panel.id, panel]));
      panels = panels.filter((panel) => panel.type === 'metric' || panel.type === 'button').map((panel, index) => {
        const starter = defaultsById.get(panel.id);
        return { ...panel, box: starter?.box || { x: 30 + (index % 5) * 4, y: 25 + (index % 6) * 7, w: 24, h: 18 } };
      });
      panels.unshift(defaults.panels[0], defaults.panels[1]);
    }
    return {
      layoutVersion: 2,
      theme: hasCustomTheme && Object.hasOwn(themes, own.theme) ? own.theme : 'console',
      palette,
      font: hasCustomTheme && Number.isFinite(own.font) ? clamp(own.font, 11, 23) : defaults.font,
      panels,
    };
  } catch {
    return defaults;
  }
}

function clamp(value, min, max) {
  return Math.min(Math.max(min, value), max);
}

function element(tag, className, text) {
  const result = document.createElement(tag);
  if (className) result.className = className;
  if (text !== undefined) result.textContent = text;
  return result;
}

function button(text, className, onClick) {
  const result = element('button', className, text);
  result.type = 'button';
  result.addEventListener('click', onClick);
  return result;
}

function select(options, value) {
  const result = element('select');
  for (const [key, label] of Object.entries(options)) {
    const option = element('option', '', label);
    option.value = key;
    result.add(option);
  }
  result.value = value;
  return result;
}

function field(text, control) {
  const label = element('label', 'terminal-field');
  label.append(element('span', '', text), control);
  return label;
}

function withinCanvas(box, panel, canvas, moving) {
  const minWidth = Math.min({ terminal: 320, shell: 320, metric: 182, button: 160 }[panel.type], canvas.clientWidth);
  const minHeight = Math.min({ terminal: 275, shell: 230, metric: 135, button: 48 }[panel.type], canvas.clientHeight);
  const w = clamp(box.w, 100 * minWidth / Math.max(1, canvas.clientWidth), 100);
  const h = clamp(box.h, 100 * minHeight / Math.max(1, canvas.clientHeight), 100);
  if (moving) return { x: clamp(box.x, 0, 100 - w), y: clamp(box.y, 0, 100 - h), w, h };
  return { x: box.x, y: box.y, w: clamp(w, 0, 100 - box.x), h: clamp(h, 0, 100 - box.y) };
}

function totals(answers, key) {
  if (key === 'responses') return number.format(answers.length);
  const values = answers.map((answer) => key === 'duration' ? answer.durationMs : answer.usage?.[key])
    .filter((value) => Number.isFinite(value));
  if (!values.length) return '—';
  const sum = values.reduce((total, value) => total + value, 0);
  if (key === 'duration') return seconds.format(sum / values.length / 1000) + '\u00a0s';
  return sum >= 10000 ? latestCounts.format(sum) : number.format(sum);
}

export function initTerminal({ getAnswers, activate, notify, layouts, saveLayout }) {
  const config = load(layouts);
  const stage = byId('terminal-stage');
  const canvas = byId('terminal-canvas');
  const main = document.querySelector('.main');
  const timeline = byId('timeline');
  const compose = document.querySelector('.compose-area');
  const dialog = byId('terminal-dialog');
  const settings = byId('terminal-settings');
  const log = byId('terminal-log');
  const rendered = new Map();
  let editing = false;
  let submitSettings;
  let savedError = false;
  let shellView;
  let aiBody;

  function persist() {
    try {
      localStorage.setItem(storage, JSON.stringify(config));
      savedError = false;
    } catch {
      if (!savedError) notify('O navegador não conseguiu salvar o layout.');
      savedError = true;
    }
    saveLayout(config);
  }

  function applyTheme(palette = config.palette, font = config.font) {
    for (const key of Object.keys(paletteLabels)) main.style.setProperty('--term-' + key, palette[key]);
    main.style.setProperty('--term-font', font + 'px');
    const red = parseInt(palette.accent.slice(1, 3), 16);
    const green = parseInt(palette.accent.slice(3, 5), 16);
    const blue = parseInt(palette.accent.slice(5, 7), 16);
    main.style.setProperty('--term-on-accent', .299 * red + .587 * green + .114 * blue > 145 ? '#121512' : '#ffffff');
    shellView?.setTheme(palette, font);
  }

  function place(panel, node) {
    if (!canvas.clientWidth || !canvas.clientHeight) return;
    const box = withinCanvas(panel.box, panel, canvas, true);
    node.style.left = box.x + '%';
    node.style.top = box.y + '%';
    node.style.width = box.w + '%';
    node.style.height = box.h + '%';
  }

  function bringForward(panel) {
    const index = config.panels.indexOf(panel);
    if (index === config.panels.length - 1) return;
    config.panels.splice(index, 1);
    config.panels.push(panel);
    for (const [level, widget] of config.panels.entries()) rendered.get(widget.id).root.style.zIndex = level + 1;
  }

  function attachHandle(handle, panel, root, resizing, pointerArea = handle) {
    const adjust = (box, dx, dy) => withinCanvas(resizing
      ? { ...box, w: box.w + dx, h: box.h + dy }
      : { ...box, x: box.x + dx, y: box.y + dy }, panel, canvas, !resizing);
    let drag;
    pointerArea.addEventListener('pointerdown', (event) => {
      const clickedButton = event.target.closest('button');
      if (!editing || event.button !== 0 || drag || (clickedButton && clickedButton !== handle)) return;
      event.preventDefault();
      bringForward(panel);
      drag = { id: event.pointerId, x: event.clientX, y: event.clientY,
        previous: { ...panel.box }, box: withinCanvas(panel.box, panel, canvas, true) };
      handle.setPointerCapture(event.pointerId);
      root.classList.add('moving');
    });
    handle.addEventListener('pointermove', (event) => {
      if (drag?.id !== event.pointerId) return;
      panel.box = adjust(drag.box, 100 * (event.clientX - drag.x) / canvas.clientWidth,
        100 * (event.clientY - drag.y) / canvas.clientHeight);
      place(panel, root);
    });
    function end(event) {
      if (drag?.id !== event.pointerId) return;
      if (event.type === 'pointercancel') panel.box = drag.previous;
      drag = null;
      root.classList.remove('moving');
      place(panel, root);
      persist();
    }
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) handle.addEventListener(event, end);
    handle.addEventListener('keydown', (event) => {
      const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!editing || !delta) return;
      event.preventDefault();
      bringForward(panel);
      const step = event.shiftKey ? 4 : 1;
      panel.box = adjust(withinCanvas(panel.box, panel, canvas, true), delta[0] * step, delta[1] * step);
      place(panel, root);
      persist();
    });
  }

  function renderMetric(panel, body) {
    body.replaceChildren();
    const summary = element('div', 'metric-scope', scopes[panel.scope] + ' · ' +
      (targets[panel.target] || 'Todas as IAs'));
    const answers = getAnswers(panel.scope).filter((answer) => answer.state === 'done' &&
      (panel.target === 'all' || answer.id === panel.target));
    const grid = element('dl', 'metric-grid');
    for (const key of panel.fields || []) {
      if (!Object.hasOwn(metrics, key)) continue;
      const cell = element('div', 'metric-cell');
      const value = element('dd', '', totals(answers, key));
      const raw = answers.map((answer) => answer.usage?.[key]).filter(Number.isFinite);
      if (raw.length && key !== 'duration' && key !== 'responses') {
        value.title = number.format(raw.reduce((sum, count) => sum + count, 0));
      }
      cell.append(element('dt', '', metrics[key]), value);
      grid.append(cell);
    }
    body.append(summary, grid);
    if (!answers.length) body.append(element('p', 'metric-status', 'As métricas aparecem após a primeira resposta.'));
    else if (answers.some((answer) => panel.fields.some((key) => key !== 'responses' &&
      !Number.isFinite(key === 'duration' ? answer.durationMs : answer.usage?.[key])))) {
      body.append(element('p', 'metric-status', 'Dados disponíveis nas respostas concluídas.'));
    }
  }

  function mountPanel(panel) {
    const root = element('section', 'term-panel term-panel-' + panel.type);
    root.dataset.panelId = panel.id;
    root.setAttribute('aria-label', panel.name);
    const header = element('div', 'term-panel-header');
    const grip = button('⠿', 'term-grip', () => {});
    grip.setAttribute('aria-label', 'Mover ' + panel.name);
    grip.title = 'Arraste para mover ou use as setas';
    header.append(grip, element('h2', '', panel.name));
    if (panel.type === 'terminal' || panel.type === 'shell') {
      header.append(element('span', 'terminal-indicator', '›_'));
    } else {
      const edit = button('Configurar', 'term-panel-edit', () => openPanelEditor(panel));
      header.append(edit);
    }
    const body = element('div', 'term-panel-body');
    if (panel.type === 'shell') {
      shellView = makeShellView('powershell');
      shellView.setTheme(config.palette, config.font);
      body.append(shellView.root);
    } else if (panel.type === 'terminal') {
      aiBody = element('div', 'terminal-ai');
      body.append(aiBody);
    }
    if (panel.type === 'button') {
      const shortcut = button(panel.name, 'term-shortcut', () => activate(panel));
      shortcut.prepend(element('span', 'shortcut-symbol', '↳'));
      body.append(shortcut);
    }
    const resize = button('◢', 'term-resize', () => {});
    resize.setAttribute('aria-label', 'Redimensionar ' + panel.name);
    resize.title = 'Arraste para redimensionar ou use as setas';
    root.append(header, body, resize);
    attachHandle(grip, panel, root, false, header);
    attachHandle(resize, panel, root, true);
    rendered.set(panel.id, { root, body });
    return { root, body };
  }

  function renderPanels() {
    for (const [id, entry] of rendered) {
      if (id === 'terminal' || id === 'desktop-shell') continue;
      entry.root.remove();
      rendered.delete(id);
    }
    for (const [index, panel] of config.panels.entries()) {
      const entry = rendered.get(panel.id) || mountPanel(panel);
      entry.root.style.zIndex = index + 1;
      if (!entry.root.isConnected) canvas.append(entry.root);
      place(panel, entry.root);
      if (panel.type === 'metric') renderMetric(panel, entry.body);
    }
  }

  function openSettings(title, fields, onSubmit) {
    byId('terminal-dialog-title').textContent = title;
    settings.replaceChildren(...fields);
    submitSettings = onSubmit;
    if (!dialog.open) dialog.showModal();
  }

  function settingsFooter(label, extras = []) {
    const controls = element('div', 'terminal-settings-footer');
    const submit = element('button', 'term-primary', label);
    submit.type = 'submit';
    controls.append(...extras, submit);
    return controls;
  }

  function openTheme() {
    const theme = select(Object.fromEntries(Object.entries(themes).map(([key, item]) => [key, item.label])), config.theme);
    const colors = element('div', 'terminal-settings-grid');
    const inputs = {};
    const font = element('input');
    font.type = 'number';
    font.min = '11';
    font.max = '23';
    font.value = config.font;
    font.required = true;
    for (const [key, label] of Object.entries(paletteLabels)) {
      const input = element('input');
      input.type = 'color';
      input.value = config.palette[key];
      inputs[key] = input;
      colors.append(field(label, input));
    }
    const palette = () => Object.fromEntries(Object.entries(inputs).map(([key, input]) => [key, input.value]));
    const preview = () => applyTheme(palette(), clamp(font.valueAsNumber || config.font, 11, 23));
    theme.addEventListener('change', () => {
      for (const [key, input] of Object.entries(inputs)) input.value = themes[theme.value][key];
      preview();
    });
    colors.addEventListener('input', preview);
    font.addEventListener('input', preview);
    const reset = button('Restaurar posições', 'outline', () => {
      const defaults = defaultPanels();
      for (const panel of config.panels) {
        panel.box = defaults.find((item) => item.id === panel.id)?.box || freeSpace(panel.type, panel.id);
      }
      renderPanels();
      persist();
      notify('Posições restauradas.');
    });
    openSettings('Aparência do terminal', [
      field('Tema', theme), colors, field('Tamanho da fonte (px)', font),
      settingsFooter('Salvar aparência', [reset]),
    ], () => {
      config.theme = theme.value;
      config.palette = palette();
      config.font = font.valueAsNumber;
      persist();
      return true;
    });
  }

  function freeSpace(type, exceptId) {
    const size = type === 'metric' ? { w: 29.5, h: 36 } : { w: 27, h: 17 };
    const overlaps = (box) => config.panels.some(({ id, box: other }) => id !== exceptId &&
      box.x < other.x + other.w && box.x + box.w > other.x &&
      box.y < other.y + other.h && box.y + box.h > other.y);
    for (let y = 3; y + size.h <= 100; y += 6) {
      for (let x = 69; x >= 1; x -= 4) {
        const box = { ...size, x, y };
        if (!overlaps(box)) return box;
      }
    }
    const offset = (config.panels.length % 7) * 3;
    return { ...size, x: 25 + offset, y: 30 + offset };
  }

  function openPanelEditor(panel, panelType) {
    const type = panel?.type || panelType;
    const title = element('input');
    title.type = 'text';
    title.maxLength = 42;
    title.required = true;
    title.value = panel?.name || (type === 'metric' ? 'Métricas de uso' : '');
    const provider = select(type === 'metric' ? { all: 'Todas as IAs', ...targets } :
      { current: 'Seleção atual', all: 'Todas as IAs', ...targets }, panel?.target || (type === 'metric' ? 'all' : 'current'));
    const fields = [field('Nome', title)];
    let detail;
    if (type === 'metric') {
      const scope = select(scopes, panel?.scope || 'thread');
      const checklist = element('fieldset', 'term-checklist');
      checklist.append(element('legend', '', 'Métricas'));
      const checks = Object.entries(metrics).map(([key, label]) => {
        const checkbox = element('input');
        checkbox.type = 'checkbox';
        checkbox.value = key;
        checkbox.checked = (panel?.fields || ['input', 'output', 'duration']).includes(key);
        const wrap = element('label');
        wrap.append(checkbox, document.createTextNode(label));
        checklist.append(wrap);
        return checkbox;
      });
      fields.push(field('IA', provider), field('Período', scope), checklist);
      detail = () => ({ target: provider.value, scope: scope.value,
        fields: checks.filter((input) => input.checked).map((input) => input.value) });
    } else {
      const action = select(actions, panel?.action || 'prompt');
      const prompt = element('textarea');
      prompt.rows = 4;
      prompt.maxLength = 12000;
      prompt.value = panel?.prompt || '';
      const promptField = field('Texto do prompt', prompt);
      const providerField = field('IA', provider);
      const update = () => {
        const usesPrompt = action.value === 'prompt' || action.value === 'send';
        promptField.hidden = providerField.hidden = !usesPrompt;
        prompt.required = usesPrompt;
      };
      action.addEventListener('change', update);
      update();
      fields.push(field('Ação do botão', action), providerField, promptField);
      detail = () => ({ target: provider.value, action: action.value, prompt: prompt.value.trim() });
    }
    const error = element('p', 'term-form-error');
    error.setAttribute('role', 'alert');
    const extras = panel ? [button('Remover painel', 'outline term-remove', () => {
      config.panels.splice(config.panels.indexOf(panel), 1);
      dialog.close();
      persist();
      renderPanels();
    })] : [];
    fields.push(error, settingsFooter(panel ? 'Salvar painel' : 'Adicionar painel', extras));
    openSettings(panel ? 'Configurar painel' : type === 'metric' ? 'Adicionar métricas' : 'Adicionar botão', fields, () => {
      const values = { ...detail(), name: title.value.trim() };
      if (!values.name || values.fields?.length === 0 ||
          (['prompt', 'send'].includes(values.action) && !values.prompt)) {
        error.textContent = 'Preencha o nome e selecione as métricas ou informe o prompt.';
        return false;
      }
      if (panel) Object.assign(panel, values);
      else {
        config.panels.push({ ...values, id: crypto.randomUUID(), type, box: freeSpace(type) });
        setEditing(true);
      }
      persist();
      renderPanels();
      return true;
    });
  }

  function refresh() {
    for (const panel of config.panels) {
      if (panel.type === 'metric' && rendered.has(panel.id)) renderMetric(panel, rendered.get(panel.id).body);
    }
  }

  byId('terminal-expand').addEventListener('click', (event) => {
    const expanded = stage.classList.toggle('terminal-expanded');
    const control = event.currentTarget;
    control.setAttribute('aria-pressed', expanded);
    control.textContent = expanded ? 'Mostrar painéis' : 'Expandir terminal';
    if (expanded) setEditing(false);
    shellView.focus();
  });
  function setEditing(enabled) {
    editing = enabled;
    stage.classList.toggle('layout-editing', editing);
    byId('terminal-edit').setAttribute('aria-pressed', editing);
    byId('terminal-edit').textContent = editing ? 'Concluir layout' : 'Editar layout';
    byId('layout-hint').hidden = !editing;
  }
  byId('terminal-edit').addEventListener('click', () => setEditing(!editing));
  byId('terminal-add').addEventListener('click', () => {
    const addButton = button('Botão personalizável', 'outline', () => openPanelEditor(null, 'button'));
    const addMetric = button('Painel de métricas', 'outline', () => openPanelEditor(null, 'metric'));
    const choices = element('div', 'terminal-add-options');
    choices.append(addButton, addMetric);
    openSettings('Adicionar ao terminal', [choices]);
  });
  byId('terminal-theme').addEventListener('click', openTheme);
  dialog.addEventListener('close', () => applyTheme());
  settings.addEventListener('submit', (event) => {
    event.preventDefault();
    if (submitSettings?.()) dialog.close();
  });
  new ResizeObserver(() => {
    for (const panel of config.panels) {
      const entry = rendered.get(panel.id);
      if (entry) place(panel, entry.root);
    }
  }).observe(canvas);
  applyTheme();
  main.classList.add('terminal-mode');
  stage.hidden = false;
  renderPanels();
  aiBody.append(timeline, compose);
  persist();
  shellView.show();

  return {
    refresh,
    showHelp() {
      this.write('/ajuda', 'Comandos locais\n/ia chatgpt|claude|gemini   Escolher IA\n/comparar                 Alternar as três IAs\n/nova                     Nova conversa\n/parar                    Interromper resposta\n//texto                   Enviar texto que começa com /');
    },
    write(command, response) {
      log.hidden = false;
      log.append(element('p', 'term-command', '> ' + command), element('pre', '', response));
      while (log.children.length > 20) log.firstElementChild.remove();
      timeline.scrollTop = timeline.scrollHeight;
    },
    clear() {
      log.replaceChildren();
      log.hidden = true;
    },
  };
}
