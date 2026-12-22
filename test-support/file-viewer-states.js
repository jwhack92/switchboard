'use strict';
// The stand-in page of the file viewer: the app's scripts and style.css over a
// fake window.api with invented files, driven into one state.
// file-viewer-states.html?state=<name>&width=<px> shows that state; without a
// state the page lists them. scripts/e2e/capture-file-viewer.js pictures them.
/* global initFilePanel, switchPanel, openFileInPanel, openFileBrowser, openDiffTab, fpViewerPanel, ViewerPanel,
   showJsonlViewer, openInJsonlDrawer */
(() => {
  const APP = 'C:\\work\\app';
  const SESSION = 's1';
  const at = relative => `${APP}\\${relative.replace(/\//g, '\\')}`;
  // A real picture for the relative image of the previewed document.
  const ICON = decodeURIComponent(new URL('../public/icon.png', window.location.href).pathname).replace(/^\/(?=[a-z]:)/i, '');

  // ── Invented files ────────────────────────────────────────────────

  const CODE = [
    "'use strict';",
    "// Totals the orders of one day.",
    "const path = require('path');",
    '',
    'const RATE = 0.0825;',
    '',
    'class Register {',
    '  constructor(orders = []) {',
    '    this.orders = orders;',
    '  }',
    '',
    '  total({ withTax = true } = {}) {',
    '    const sum = this.orders.reduce((all, order) => all + order.price * order.count, 0);',
    "    return withTax ? Math.round(sum * (1 + RATE) * 100) / 100 : sum; // rounded to cents, as the receipt printer does it and the ledger expects it",
    '  }',
    '}',
    '',
    ...Array.from({ length: 40 }, (_, i) => `const item${i + 1} = { name: \`part ${i + 1}\`, price: ${(i + 1) * 3}, count: ${i % 4} };`),
    '',
    'module.exports = { Register, path };',
    '',
  ].join('\n');

  const GUIDE = [
    '# Order register',
    '',
    'The register totals the orders of one day. This paragraph is wrapped by its writer at a short width,',
    'so a preview that keeps every line break would show it as two ragged lines instead of one flowing one.',
    '',
    '## Setting up',
    '',
    '- Read `src/app.js:12` before changing the rounding.',
    '- The old notes are in [the missing page](nowhere.md).',
    '- The code itself: [app.js](../src/app.js#L12).',
    '- A command such as `npm test` is not a file.',
    '',
    '- [x] Totals with tax',
    '- [ ] Totals by region',
    '',
    '> A quote: the ledger is the record, the printer is a copy of it.',
    '',
    '### Rates',
    '',
    '| Region | Rate | Rounding | Printed on the receipt | Kept in the ledger | Note |',
    '|---|---|---|---|---|---|',
    '| North | 8.25% | to cents | yes | yes | applies to parts and to labor alike |',
    '| South | 7.00% | to cents | no | yes | parts only |',
    '',
    '#### Example',
    '',
    '```js',
    'const register = new Register([{ price: 4, count: 3 }]);',
    "console.log(register.total({ withTax: false })); // 12, and a comment long enough to scroll sideways in its own box",
    '```',
    '',
    '```sql',
    'SELECT region, SUM(total) AS taken FROM orders WHERE day = CURRENT_DATE GROUP BY region;',
    '```',
    '',
    '```bash',
    'if [ -f orders.db ]; then',
    '  echo "found $HOME/orders.db"',
    'fi',
    '```',
    '',
    '```',
    'a block with no language stays plain',
    '```',
    '',
    '![logo](img/logo.png)',
    '',
    '![a remote chart](https://blocked.example/chart.png)',
    '',
    '---',
    '',
    'The end.',
    '',
  ].join('\n');

  const JSON_TEXT = JSON.stringify({
    name: 'register', version: '1.4.0', private: true, retries: 3, owner: null,
    regions: [{ id: 'north', rate: 0.0825 }, { id: 'south', rate: 0.07 }],
    paths: { orders: 'data/orders.db', receipts: 'out/receipts/very/long/folder/name/that/has/to/wrap/receipt-template.txt' },
  }, null, 2);

  const PDF = [
    '%PDF-1.4',
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    '4 0 obj << /Length 48 >> stream',
    'BT /F1 24 Tf 72 700 Td (Invented manual) Tj ET',
    'endstream endobj',
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    'trailer << /Root 1 0 R >>',
    '%%EOF',
  ].join('\n');

  const HTML = '<!doctype html><title>Report</title><body style="font-family:sans-serif;margin:24px">'
    + '<h1>Invented report</h1><p>A page with no background of its own.</p></body>';

  function chart() {
    const canvas = document.createElement('canvas');
    canvas.width = 960;
    canvas.height = 540;
    const paint = canvas.getContext('2d');
    paint.fillStyle = '#282a36';
    paint.fillRect(0, 0, 960, 540);
    ['#ff79c6', '#8be9fd', '#50fa7b', '#f1fa8c', '#bd93f9'].forEach((color, i) => {
      paint.fillStyle = color;
      paint.fillRect(80 + i * 170, 460 - (i + 1) * 70, 110, (i + 1) * 70);
    });
    return canvas.toDataURL('image/png').split(',')[1];
  }

  const DEEP = 'packages/register-with-a-long-package-name/src/components/dialogs/settings/AdvancedSettingsPanel.js';

  const files = new Map(Object.entries({
    [at('src/app.js')]: CODE,
    [at('src/index.js')]: "module.exports = require('./app.js');\n",
    [at('test/index.js')]: "require('../src/index.js');\n",
    [at('docs/guide.md')]: GUIDE,
    [at('README.md')]: '# Register\n\nSee [the guide](docs/guide.md).\n',
    [at('package.json')]: JSON_TEXT,
    [at('data/settings.json')]: JSON_TEXT,
    [at('data/broken.json')]: '{\n  "name": "register",\n  "retries": 3,\n}\n',
    [at('assets/chart.png')]: () => ({ previewType: 'image', mimeType: 'image/png', base64: chart() }),
    [at('docs/manual.pdf')]: { previewType: 'pdf', mimeType: 'application/pdf', base64: btoa(PDF) },
    [at('site/report.html')]: () => ({ previewType: 'html', previewUrl: URL.createObjectURL(new Blob([HTML], { type: 'text/html' })) }),
    [at('build/data.bin')]: { ok: false, code: 'PREVIEW_UNAVAILABLE', error: 'This kind of file has no preview here.' },
    [at(DEEP)]: CODE,
    [at('plans/plan.md')]: '# Plan\n\n1. Read [the guide](../docs/guide.md).\n2. Change `src/app.js`.\n',
    ...Object.fromEntries(['config', 'money', 'printer', 'ledger', 'regions'].map(name => [at(`src/${name}.js`), `// ${name}\n`])),
  }));

  let saveAnswer = { ok: true };
  const changed = [];

  function read(filePath) {
    if (filePath === at('slow.log')) return new Promise(() => {});
    let file = files.get(filePath);
    if (typeof file === 'function') file = file();
    if (file === undefined) return { ok: false, error: `ENOENT: no such file or directory, open '${filePath}'` };
    if (typeof file === 'string') return { ok: true, filePath, previewType: 'text', content: file };
    return file.ok === false ? file : { ok: true, filePath, ...file };
  }

  // ── Invented folders ──────────────────────────────────────────────

  const entry = (name, type = 'file', size = 0, viewable = type === 'file') =>
    ({ name, relativePath: name, type, size, viewable });
  const MIXED = [
    ...['.git', 'assets', 'build', 'data', 'docs', 'node_modules', 'site', 'src', 'test'].map(name => entry(name, 'directory')),
    entry('.gitignore', 'file', 42), entry('archive.zip', 'file', 48_233_100, false), entry('data.csv', 'file', 1_204_000),
    entry('LICENSE', 'file', 1081), entry('logo.png', 'file', 20_480), entry('manual.pdf', 'file', 734_003),
    entry('package.json', 'file', 612), entry('pipe', 'other', 0), entry('README.md', 'file', 2311),
  ];
  const FOLDERS = {
    '': MIXED,
    long: [
      entry('a-folder-with-a-name-that-goes-on-and-on-past-the-edge-of-any-panel-anyone-would-drag', 'directory'),
      entry('a-file-with-a-name-that-goes-on-and-on-past-the-edge-of-any-panel-anyone-would-drag.config.backup.json', 'file', 9_800),
      entry('NoSpacesAtAllInThisVeryLongGeneratedComponentNameWrittenByATool.tsx', 'file', 123_456_789),
    ],
    empty: [],
    big: Array.from({ length: 2000 }, (_, i) => entry(`receipt-${String(i + 1).padStart(5, '0')}.txt`, 'file', 200 + i)),
    src: [entry('app.js', 'file', 3_000), entry('index.js', 'file', 40)],
  };

  // ── window.api ────────────────────────────────────────────────────

  const references = {
    'src/app.js': { filePath: at('src/app.js') },
    'src/app.js:12': { filePath: at('src/app.js'), line: 12 },
    '../src/app.js': { filePath: at('src/app.js') },
    '../docs/guide.md': { filePath: at('docs/guide.md') },
    'docs/guide.md': { filePath: at('docs/guide.md') },
    'img/logo.png': { filePath: ICON },
  };

  const messages = [
    { type: 'user', timestamp: '2026-01-05T10:00:00Z', cwd: APP,
      message: { content: 'Where is the rounding done?\nAnd in which file are the rates?' } },
    { type: 'assistant', timestamp: '2026-01-05T10:00:05Z', cwd: APP, message: { content: [
      { type: 'text', text: 'It is in `src/app.js:12`:\n\n```js\nconst sum = orders.reduce((all, order) => all + order.price, 0);\n'
        + 'return Math.round(sum * 100) / 100; // rounded to cents, as the receipt printer does it\n```\n\n'
        + '| Region | Rate | Rounding | Printed | Ledger | Note |\n|---|---|---|---|---|---|\n'
        + '| North | 8.25% | to cents | yes | yes | parts and labor |\n' },
      { type: 'tool_use', id: 't1', name: 'Read', input: { file_path: at('src/app.js'), offset: 12, limit: 4 } },
    ] } },
  ];

  const api = {
    platform: 'win32',
    listProjectDirectory: async (_root, relative) => {
      if (relative === 'locked') return { ok: false, error: "EACCES: permission denied, scandir 'C:\\work\\app\\locked'" };
      const entries = FOLDERS[relative] || [];
      return { ok: true, entries, ...(relative === 'big' ? { truncated: true, total: 5321 } : {}) };
    },
    readFileForPanel: async filePath => read(filePath),
    readProjectFile: async (root, relative) => read(`${root}\\${relative.replace(/\//g, '\\')}`),
    saveFileForPanel: async () => saveAnswer,
    findInFiles() {},
    stopFindInFiles() {},
    onFindInFiles() {},
    watchFile() {},
    unwatchFile() {},
    onFileChanged: fn => changed.push(fn),
    getSessionFileRoots: async () => [{ path: APP, label: 'Launch folder' }, { path: 'C:\\work\\shared', label: 'Attached folder' }],
    resolveTerminalFiles: async asked => asked.map(one => references[one] || null),
    writeClipboard: async () => {},
    readSessionJsonl: async () => ({ entries: messages, start: 0 }),
    listSessionAgents: async () => [],
  };
  // Anything else a script asks for does nothing.
  window.api = new Proxy(api, { get: (target, name) => (name in target ? target[name] : async () => null) });

  // From terminal-manager.js and app.js, which are not on this page.
  window.isMac = false;
  window.activeSessionId = SESSION;

  // ── States ────────────────────────────────────────────────────────

  const frames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const settle = (ms = 120) => new Promise(resolve => setTimeout(resolve, ms)).then(frames);
  const $ = selector => document.querySelector(selector);

  async function open(relative, target) {
    await openFileInPanel(SESSION, at(relative), target);
    await settle();
  }

  async function folder(relative) {
    openFileBrowser(SESSION, relative, { focus: true });
    await settle();
  }

  async function preview(relative) {
    await open(relative);
    fpViewerPanel.toolbar.previewBtn.click();
    await settle();
  }

  function press(element, key) {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  }

  function typeInto(input, text) {
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  }

  function edit(text) {
    fpViewerPanel.editorView.dispatch({ changes: { from: 0, to: 0, insert: text } });
  }

  const diff = async (inline) => {
    openDiffTab(SESSION, 'd1', { oldFilePath: at('src/app.js'), oldContent: CODE, tabName: 'app.js',
      newContent: CODE.replace('const RATE = 0.0825;', 'const RATE = 0.085; // raised in March')
        .replace('withTax = true', 'withTax = false') });
    await settle();
    const toggle = [...document.querySelectorAll('#file-panel-diff button')].find(one => /^(Inline|Side-by-Side)$/.test(one.textContent));
    if (toggle.textContent === (inline ? 'Inline' : 'Side-by-Side')) toggle.click();
    await settle();
  };

  async function choose(count, extra) {
    const choices = Array.from({ length: count }, (_, i) => ({
      filePath: at(`packages/package-${i + 1}/src/components/settings/index.js`),
      label: i % 3 ? 'Attached folder' : 'Launch folder',
    }));
    window.FileRefs.chooseFile({ clientX: 24, clientY: 60 }, { choices, ...extra }, () => {});
    await settle();
  }

  async function planViewer() {
    $('#terminal-area').style.display = 'none';
    const container = $('#plan-viewer');
    container.style.display = 'flex';
    const panel = new ViewerPanel(container, { language: 'markdown', copyPath: true, copyContent: true,
      onSave: async () => ({ ok: true }) });
    panel.open('plan.md', at('plans/plan.md'), read(at('plans/plan.md')).content);
    await panel.openLinked({ filePath: at('docs/guide.md') });
    await settle();
  }

  async function messageList() {
    await showJsonlViewer({ sessionId: SESSION, name: 'Rounding of the day total' });
    await settle(400);
  }

  const panelStates = {
    'folder-mixed': async () => { await open('src/app.js'); await folder(''); },
    'folder-long-names': () => folder('long'),
    'folder-empty': () => folder('empty'),
    'folder-error': () => folder('locked'),
    'folder-cut': () => folder('big'),
    'folder-hidden-shown': async () => {
      localStorage.setItem('fileBrowserShowHidden', 'true');
      await folder('');
    },
    'folder-keyboard': async () => {
      await folder('');
      for (const key of ['ArrowDown', 'ArrowDown', 'ArrowDown']) press($('.file-browser-list'), key);
      await settle();
    },
    'code-file': () => open('src/app.js', { line: 12, endLine: 15 }),
    'markdown-source': () => open('docs/guide.md'),
    'markdown-preview': () => preview('docs/guide.md'),
    'markdown-preview-code': async () => {
      await preview('docs/guide.md');
      const view = $('#file-panel-viewer .markdown-preview');
      view.scrollTop = view.querySelector('h4').offsetTop - view.offsetTop - 8;
      await settle(400);
    },
    'markdown-preview-end': async () => {
      await preview('docs/guide.md');
      const view = $('#file-panel-viewer .markdown-preview');
      view.scrollTop = view.scrollHeight;
      await settle(400);
    },
    'json-reader': () => preview('data/settings.json'),
    'json-error': () => preview('data/broken.json'),
    image: () => open('assets/chart.png'),
    'image-full': async () => {
      await open('assets/chart.png');
      $('.viewer-panel-image').click();
      await settle();
    },
    pdf: () => open('docs/manual.pdf'),
    html: () => open('site/report.html'),
    'cannot-preview': () => open('build/data.bin'),
    'open-failed': () => open('logs/missing.log'),
    loading: async () => {
      openFileInPanel(SESSION, at('slow.log'));
      await settle();
    },
    'changed-on-disk': async () => {
      await open('src/app.js');
      edit('// my unsaved line\n');
      files.set(at('src/app.js'), `// written by someone else\n${CODE}`);
      for (const fn of changed) fn(at('src/app.js'));
      await settle();
    },
    'save-failed': async () => {
      await open('src/app.js');
      edit('// my unsaved line\n');
      saveAnswer = { ok: false, error: 'EPERM: operation not permitted' };
      fpViewerPanel.toolbar.saveBtn.click();
      await settle(700);
    },
    'edited-tab': async () => {
      await open('README.md');
      await open('src/app.js');
      edit('// my unsaved line\n');
      await settle();
    },
    'tabs-1': () => open('src/index.js'),
    'tabs-3': async () => {
      for (const name of ['src/index.js', 'README.md', 'test/index.js']) await open(name);
    },
    'tabs-8': async () => {
      for (const name of ['src/index.js', 'README.md', 'test/index.js', 'package.json', 'src/config.js', 'src/money.js',
        'src/printer.js', 'docs/guide.md']) await open(name);
    },
    'diff-side-by-side': () => diff(false),
    'diff-inline': () => diff(true),
    'find-code': async () => {
      await open('src/app.js');
      fpViewerPanel.find();
      typeInto($('#file-panel-viewer .terminal-search-input'), 'order');
      await settle();
    },
    'find-preview': async () => {
      await preview('docs/guide.md');
      fpViewerPanel.find();
      typeInto($('#file-panel-viewer .terminal-search-input'), 'ledger');
      await settle(400);
    },
    'long-breadcrumb': () => open(DEEP),
  };

  const windowStates = {
    'chooser-2': () => choose(2),
    'chooser-20-of-34': () => choose(20, { more: 14 }),
    'chooser-stopped': () => choose(3, { partial: true }),
    'plan-with-back': planViewer,
    messages: messageList,
    'message-drawer': async () => {
      await messageList();
      await openInJsonlDrawer({ filePath: at('src/app.js'), line: 12 });
      await settle(300);
    },
  };

  window.STATES = [
    ...Object.keys(panelStates).map(name => ({ name, surface: 'panel' })),
    ...Object.keys(windowStates).map(name => ({ name, surface: 'window' })),
  ];

  function listStates() {
    const list = document.createElement('ul');
    list.style.cssText = 'position:absolute;inset:0;overflow:auto;padding:16px 32px;background:#111118;z-index:100;line-height:1.8';
    for (const { name } of window.STATES) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `?state=${name}&width=450`;
      link.textContent = name;
      link.style.color = '#8ccbff';
      item.appendChild(link);
      list.appendChild(item);
    }
    document.body.appendChild(list);
  }

  async function main() {
    const query = new URLSearchParams(window.location.search);
    const state = query.get('state');
    if (!state) listStates();
    else {
      localStorage.clear();
      localStorage.setItem('filePanelWidth', query.get('width') || '450');
      window.sessionMap = new Map([[SESSION, { sessionId: SESSION, projectPath: APP }]]);
      window.openSessions = new Map();
      window.jsonlViewer = $('#jsonl-viewer');
      window.jsonlViewerTitle = $('#jsonl-viewer-title');
      window.jsonlViewerSessionId = $('#jsonl-viewer-session-id');
      window.jsonlViewerBody = $('#jsonl-viewer-body');
      window.placeholder = document.createElement('div');
      window.terminalArea = $('#terminal-area');
      window.hideAllViewers = () => {};
      // What projects-view.js's window focus listener reads from app.js.
      window.searchMatchIds = null;
      window.showArchived = false;
      window.cachedProjectTree = { projects: [] };
      initFilePanel();
      switchPanel(SESSION);
      await (panelStates[state] || windowStates[state])();
      await settle(300);
    }
    document.documentElement.dataset.ready = '1';
  }

  window.addEventListener('load', () => main().catch(err => console.error(err?.stack || String(err))));
})();
