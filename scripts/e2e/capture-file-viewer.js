'use strict';
// Pictures every state of test-support/file-viewer-states.html at several panel
// widths and checks the layout. It opens that page only, never Switchboard's
// main.js, so it touches no database. Not part of `npm test`.
//
//   node_modules/electron/dist/electron.exe scripts/e2e/capture-file-viewer.js
//     --user-data-dir=<new folder> --out=<folder> [--only=a,b] [--widths=280,450,800]

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, session } = require('electron');

const PAGE = path.join(__dirname, '..', '..', 'test-support', 'file-viewer-states.html');
const HEIGHT = 760;
// What a panel leaves the terminal, and the resize handle.
const BESIDE_PANEL = 204;
// Electron logs these from inside its PDF viewer, which shows the file all the same.
const PDF_VIEWER_NOISE = /sandboxed_renderer\.bundle\.js script failed to run|object null is not iterable/;
// What is drawn inside a frame takes longer than the page knows of: the PDF
// viewer about five seconds.
const EXTRA_WAIT = { pdf: 8000, html: 1500 };

const argument = name => process.argv.find(one => one.startsWith(`--${name}=`))?.slice(name.length + 3);
const out = argument('out');
const only = argument('only')?.split(',');
const widths = (argument('widths') || '280,450,800').split(',').map(Number);

if (!out || !argument('user-data-dir')) {
  console.error('usage: capture-file-viewer.js --user-data-dir=<new folder> --out=<folder>');
  app.exit(2);
}

/** Runs in the page: what is wrong with the layout of the state on screen. */
function layoutProblems(surface) {
  const problems = [];
  const shown = element => element && element.getClientRects().length > 0;
  const box = element => element.getBoundingClientRect();
  const name = element => `${element.tagName.toLowerCase()}.${String(element.className).split(' ')[0]}`;
  const root = document.querySelector(surface === 'panel' ? '#file-panel' : 'body');
  const edge = box(root);

  const list = document.querySelector('.file-browser-list');
  if (shown(list)) {
    const toolbar = box(document.querySelector('#file-panel-browser .viewer-toolbar'));
    if (box(list).top < toolbar.bottom - 0.5) problems.push('the folder list does not lie below the toolbar');
    if (box(list).bottom > edge.bottom + 0.5) problems.push('the folder list runs out of the panel');
    const rows = [...list.querySelectorAll('.file-browser-row')];
    const odd = rows.filter(row => box(row).height !== 26);
    if (odd.length) problems.push(`${odd.length} folder rows are not 26px high, one is ${box(odd[0]).height}`);
    if (rows.length && box(list).height < 26) problems.push('the folder list shows none of its rows');
    // More rows than fit: the list scrolls, nothing around it.
    if (rows.length * 26 > box(root).height) {
      list.scrollTop = 200;
      if (list.scrollHeight <= list.clientHeight || list.scrollTop !== 200) problems.push('the full folder list does not scroll');
      list.scrollTop = 0;
    }
  }

  // Wider than the panel. Code, tables and the tab strip scroll in their own box,
  // and a long name is cut with an ellipsis.
  const cut = element => {
    for (let el = element.parentElement; el && el !== root; el = el.parentElement) {
      if (getComputedStyle(el).textOverflow === 'ellipsis') return true;
    }
    return false;
  };
  const wide = new Set();
  for (const element of root.querySelectorAll('*')) {
    if (!shown(element) || element.closest('.cm-editor, .cm-mergeView, table, pre, #file-panel-tabs, .viewer-image-stage.full')) continue;
    if (surface !== 'panel' && element.closest('#terminal-area, #file-panel, #file-panel-resize-handle')) continue;
    const rect = box(element);
    if (rect.width && (rect.right > edge.right + 1 || rect.left < edge.left - 1) && !cut(element)) wide.add(name(element));
  }
  if (wide.size) problems.push(`wider than the ${surface}: ${[...wide].slice(0, 6).join(', ')}`);
  for (const view of root.querySelectorAll('.markdown-preview, .json-reader, .fp-message, .file-browser-list, #jsonl-viewer-body')) {
    if (shown(view) && view.scrollWidth > view.clientWidth + 1) problems.push(`${name(view)} scrolls sideways`);
  }
  // A button the toolbar cuts off is out of reach.
  for (const button of document.querySelectorAll('.viewer-toolbar button')) {
    if (!shown(button)) continue;
    const holder = box(button.closest('.viewer-toolbar-info') || button.closest('.viewer-toolbar'));
    if (box(button).right > holder.right + 0.5 || box(button).left < holder.left - 0.5) problems.push(`${name(button)} "${button.title}" is cut off`);
  }

  const media = document.querySelector('.viewer-panel-media');
  const frame = media?.querySelector('iframe');
  if (shown(frame)) {
    const share = (box(frame).width * box(frame).height) / (box(media).width * box(media).height);
    if (share < 0.9) problems.push(`the frame fills ${Math.round(share * 100)}% of the pane`);
  }
  return problems;
}

async function until(win, expression, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await win.webContents.executeJavaScript(expression)) return true;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  return false;
}

async function run() {
  fs.mkdirSync(out, { recursive: true });
  const problems = [];
  let current = '';
  const report = text => problems.push(`${current}: ${text}`);

  session.defaultSession.on('will-download', (event, item) => {
    event.preventDefault();
    report(`a download started instead of a view (${item.getMimeType()})`);
  });
  // The web preferences of main.js, without its preload.
  const win = new BrowserWindow({ show: false, frame: false, useContentSize: true, width: 800, height: HEIGHT,
    webPreferences: { offscreen: true, nodeIntegration: false, contextIsolation: true } });
  win.webContents.on('console-message', event => {
    // The invented remote image is there to be refused.
    if (event.level !== 'error' || event.message.includes('blocked.example')) return;
    if (current.startsWith('pdf ') && PDF_VIEWER_NOISE.test(event.message)) return;
    report(`logged: ${event.message}`);
  });
  win.webContents.on('render-process-gone', (_event, details) => report(`the page crashed: ${details.reason}`));
  // A hidden window never has the focus, and without it no focus ring is drawn.
  win.webContents.debugger.attach();

  await win.loadFile(PAGE);
  await until(win, "document.documentElement.dataset.ready === '1'", 10000);
  const states = (await win.webContents.executeJavaScript('window.STATES'))
    .filter(state => !only || only.includes(state.name));

  let pictures = 0;
  for (const { name, surface } of states) {
    for (const width of widths) {
      current = `${name} at ${width}`;
      win.setContentSize(surface === 'panel' ? width + BESIDE_PANEL : width, HEIGHT);
      await win.loadFile(PAGE, { query: { state: name, width: String(width) } });
      await win.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
      if (!await until(win, "document.documentElement.dataset.ready === '1'", 20000)) report('never got ready');
      if (EXTRA_WAIT[name]) await new Promise(resolve => setTimeout(resolve, EXTRA_WAIT[name]));
      for (const problem of await win.webContents.executeJavaScript(`(${layoutProblems})('${surface}')`)) report(problem);
      const rect = surface === 'panel'
        ? await win.webContents.executeJavaScript(
          "(({ x, y, width, height }) => ({ x: Math.round(x), y: Math.round(y), width: Math.round(width), height: Math.round(height) }))(document.querySelector('#file-panel').getBoundingClientRect())")
        : undefined;
      const image = await win.webContents.capturePage(rect);
      fs.writeFileSync(path.join(out, `${name}-${width}.png`), image.toPNG());
      pictures++;
    }
  }

  const text = [`${pictures} pictures, ${problems.length} problems`, ...problems].join('\n');
  fs.writeFileSync(path.join(out, 'report.txt'), `${text}\n`);
  console.log(text);
  app.exit(problems.length ? 1 : 0);
}

// The same pixels on a scaled screen.
app.commandLine.appendSwitch('force-device-scale-factor', '1');
// A run that hangs ends itself.
setTimeout(() => app.exit(3), 5 * 60 * 1000).unref();
if (out && argument('user-data-dir')) app.whenReady().then(run).catch(err => { console.error(err); app.exit(2); });
