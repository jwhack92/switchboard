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

test('no other call drops the answer of writeClipboard', () => {
  const calls = fs.readdirSync(PUBLIC).filter(f => f.endsWith('.js') && !f.endsWith('-bundle.js'))
    .flatMap(f => read(f).split('\n').filter(l => /\.writeClipboard\(/.test(l) && !/^\s*(\/\/|\*)/.test(l)).map(l => `${f}: ${l.trim()}`));
  assert.deepEqual(calls.sort(), [
    'copy-text.js: await window.api.writeClipboard(text);',
    'main-fault-notice.js: answer = main.writeClipboard(details);',         // has its own Copied / Not copied
    'terminal-manager.js: window.api.writeClipboard(text).catch(() => {});', // OSC 52: a program copies, not the user
  ]);
});
