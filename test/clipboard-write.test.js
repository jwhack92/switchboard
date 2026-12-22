const test = require('node:test');
const assert = require('node:assert/strict');
const { checkedClipboard } = require('../clipboard-write');

// While another program holds the Windows clipboard, Electron's writeText
// reports success and writes nothing (measured on Electron 41 and 44).

/** A clipboard that is held by another program for the first `held` writes. */
function fake({ held = 0, change = (t) => t, platform = 'win32', promises = false } = {}) {
  const log = [];
  let text = 'old';
  const answer = (v) => (promises ? Promise.resolve(v) : v);
  const clipboard = checkedClipboard({
    writeText: (t) => { log.push('write'); if (held-- <= 0) text = change(t); return answer(undefined); },
    readText: () => { log.push('read'); return answer(text); },
  }, { platform, wait: async () => { log.push('wait'); } });
  return { clipboard, log, text: () => text };
}

test('a write that arrives is checked once, whether Electron answers at once or with a promise', async () => {
  for (const promises of [false, true]) {
    const f = fake({ promises });
    await f.clipboard.writeText('new');
    assert.equal(f.text(), 'new');
    assert.deepEqual(f.log, ['write', 'read']);
  }
});

test('a clipboard that is held for a moment gets a second try', async () => {
  const f = fake({ held: 1 });
  await f.clipboard.writeText('new');
  assert.equal(f.text(), 'new');
  assert.deepEqual(f.log, ['write', 'read', 'wait', 'write', 'read']);
});

test('one that stays held is a failure, and the message does not repeat the text', async () => {
  const f = fake({ held: 9 });
  await assert.rejects(f.clipboard.writeText('my secret'), (e) => /not written/.test(e.message) && !e.message.includes('secret'));
  assert.equal(f.log.filter(x => x === 'write').length, 2);
});

test('the second try of an older copy never replaces a newer one, and is no error', async () => {
  let text = 'old', held = 1, retry;
  const writes = [];
  const clipboard = checkedClipboard({
    writeText: (t) => { writes.push(t); if (held-- <= 0) text = t; },
    readText: () => text,
  }, { platform: 'win32', wait: () => new Promise((resolve) => { retry = resolve; }) });
  const older = clipboard.writeText('older');
  await new Promise(setImmediate);
  await clipboard.writeText('newer');
  retry();
  await older;
  assert.equal(text, 'newer');
  assert.deepEqual(writes, ['older', 'newer']);
});

test('line breaks that come back the Windows way are the same text', async () => {
  const f = fake({ change: (t) => t.replace(/\r?\n/g, '\r\n') });
  await f.clipboard.writeText('a\nb\r\nc');
  assert.deepEqual(f.log, ['write', 'read']);
});

test('elsewhere it is not read back: Wayland and macOS may refuse or ask', async () => {
  for (const platform of ['linux', 'darwin']) {
    const f = fake({ held: 9, platform });
    await f.clipboard.writeText('new');
    assert.deepEqual(f.log, ['write']);
  }
});

test('a write that Electron itself refuses is passed on', async () => {
  const clipboard = checkedClipboard({ writeText: async () => { throw new Error('refused'); }, readText: () => '' }, { platform: 'linux' });
  await assert.rejects(clipboard.writeText('x'), /refused/);
});

test('main.js copies through it', () => {
  const main = require('fs').readFileSync(require('path').join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /^const clipboard = require\('\.\/clipboard-write'\)\.checkedClipboard\(electronClipboard\);$/m);
});
