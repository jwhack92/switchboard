const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// A copy that fails says so (public/copy-text.js). Before, the four copy
// actions below dropped the answer, so a failed copy looked like a good one
// and the next paste gave the old text.

const PUBLIC = path.join(__dirname, '..', 'public');
const read = (file) => fs.readFileSync(path.join(PUBLIC, file), 'utf8');

function harness(writeClipboard) {
  const shown = [];
  const timers = [];
  const ctx = {
    window: { api: { writeClipboard } },
    document: {
      querySelector: () => shown[0] || null,
      createElement: () => ({ attrs: {}, setAttribute(k, v) { this.attrs[k] = v; }, remove() { shown.splice(shown.indexOf(this), 1); } }),
      body: { appendChild: (el) => shown.push(el) },
    },
    setTimeout: (fn) => timers.push(fn), clearTimeout() {},
  };
  vm.createContext(ctx);
  vm.runInContext(read('copy-text.js'), ctx, { filename: 'copy-text.js' });
  return { copyText: ctx.copyText, shown, timers };
}

test('a copy that works shows nothing', async () => {
  const written = [];
  const h = harness(async (text) => { written.push(text); });
  assert.equal(await h.copyText('abc'), true);
  assert.deepEqual(written, ['abc']);
  assert.deepEqual(h.shown, []);
});

test('a copy that fails says so, once, and never rejects', async () => {
  for (const write of [async () => { throw new Error('no clipboard'); }, () => { throw new Error('no bridge'); }, undefined]) {
    const h = harness(write);
    assert.equal(await h.copyText('abc'), false);
    assert.equal(await h.copyText('abc'), false);
    assert.equal(h.shown.length, 1);
    assert.match(h.shown[0].textContent, /^Not copied/);
    assert.ok(!h.shown[0].textContent.includes('abc'), 'what was to be copied may be private');
    assert.equal(h.shown[0].attrs.role, 'alert');
    h.timers.at(-1)();
    assert.deepEqual(h.shown, [], 'and it goes away by itself');
  }
});

test('the four copy actions go through it, and the page loads it before them', () => {
  assert.match(read('terminal-manager.js'), /\bcopyText\(terminal\.getSelection\(\)\);/);
  assert.match(read('file-actions.js'), /label: 'Copy path', onClick: \(\) => copyText\(projectEntryPath\(root, entry\.relativePath\)\)/);
  assert.match(read('file-actions.js'), /label: 'Copy relative path', onClick: \(\) => copyText\(entry\.relativePath\)/);
  assert.match(read('projects-view.js'), /label: 'Copy session ID', onClick: \(\) => copyText\(session\.sessionId\)/);
  const html = read('index.html');
  assert.ok(html.indexOf('src="copy-text.js"') > 0);
  assert.ok(html.indexOf('src="copy-text.js"') < html.indexOf('src="file-actions.js"'));
});

test('a page that no browser takes is said, with its address', async () => {
  const said = [];
  const { document } = (() => ({ document: { querySelector: () => null, createElement: () => ({ setAttribute() {}, remove() {} }), body: { appendChild: (el) => said.push(el.textContent) } } }))();
  const ctx = vm.createContext({ document, setTimeout: () => 0, clearTimeout() {}, window: { api: { openExternal: async (url) => { if (/bad/.test(url)) throw new Error('no browser'); } } } });
  vm.runInContext(read('copy-text.js'), ctx);
  assert.equal(await ctx.openWebPage('https://ok.example/'), true);
  assert.deepEqual(said, []);
  assert.equal(await ctx.openWebPage('https://bad.example/'), false);
  assert.deepEqual(said, ['The browser did not open. The address is https://bad.example/']);
});

test('a longer note stays longer', () => {
  const ctx = vm.createContext({});
  vm.runInContext(read('copy-text.js'), ctx);
  assert.equal(ctx.noteTime('Link copied.'), 4000);
  assert.ok(ctx.noteTime('Typed but not sent: the input box does not show just this command. Look at it, then press Enter.') > 8000);
});

test('a note about what is still to be done waits for somebody who looks away, and any other one goes', () => {
  let timers = [];
  const window = new EventTarget();
  const notes = [];
  const document = { querySelector: () => notes.at(-1) ?? null, createElement: () => ({ setAttribute() {}, remove() { notes.splice(notes.indexOf(this), 1); } }), body: { appendChild: (el) => notes.push(el) } };
  const ctx = vm.createContext({ document, window, AbortController, clearTimeout: () => { timers = []; }, setTimeout: (does, ms) => timers.push({ does, ms }) });
  vm.runInContext(read('copy-text.js'), ctx);
  const passes = () => { const [one] = timers.splice(0, 1); one.does(); return one.ms; };
  const shown = () => notes.map((one) => one.textContent);

  ctx.showCopyNote('Link copied.');
  passes();
  assert.deepEqual(shown(), []);

  ctx.showCopyNote('Not sent yet.', { isKept: true });
  window.dispatchEvent(new Event('pointermove')); // still there right after the click: that is not enough
  passes();
  assert.deepEqual([shown(), timers.length], [['Not sent yet.'], 0]);
  window.dispatchEvent(new Event('keydown'));
  window.dispatchEvent(new Event('pointermove'));
  assert.deepEqual([shown(), timers.length], [['Not sent yet.'], 1], 'it can still be read');
  assert.equal(passes(), 4000);
  assert.deepEqual(shown(), []);

  ctx.showCopyNote('Not sent yet.', { isKept: true });
  passes();
  ctx.showCopyNote('Link copied.'); // another one takes its place
  window.dispatchEvent(new Event('keydown'));
  assert.deepEqual([shown(), timers.map((one) => one.ms)], [['Link copied.'], [4000]]);
  passes();
  assert.deepEqual([shown(), timers.length], [[], 0]);
});

test('no other call drops the answer of writeClipboard', () => {
  const calls = fs.readdirSync(PUBLIC).filter(f => f.endsWith('.js') && !f.endsWith('-bundle.js'))
    .flatMap(f => read(f).split('\n').filter(l => /\.writeClipboard\(/.test(l) && !/^\s*(\/\/|\*)/.test(l)).map(l => `${f}: ${l.trim()}`));
  assert.deepEqual(calls.sort(), [
    'copy-text.js: await window.api.writeClipboard(text);',
    'main-fault-notice.js: answer = main.writeClipboard(details);',         // has its own Copied / Not copied
  ]);
});
