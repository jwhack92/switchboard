'use strict';
// public/session-paste.js: what is made of a paste, and when nothing is typed.

const test = require('node:test');
const assert = require('node:assert/strict');
const PromptScreen = require('../public/prompt-screen');
const SessionPaste = require('../public/session-paste');

const RULE = '\u2500'.repeat(40);
const BOX = { rows: ['', RULE, '\u276f ', RULE, ''], cursorY: 2 };
const QUESTION = { rows: ['Proceed?', '\u276f 1. Yes', '  2. No', 'Enter to confirm'], cursorY: 1 };

const textItem = { kind: 'string', type: 'text/plain' };
const file = (path, { type = 'image/png', size = 10 } = {}) => ({ path, type, size, arrayBuffer: async () => new ArrayBuffer(size) });
function clipboard({ text = '', files = [], types = [] }) {
  const items = files.map((f) => ({ kind: 'file', type: f?.type || 'image/png', getAsFile: () => f }));
  return { types: text ? ['text/plain', ...types] : types, items: text ? [textItem, ...items] : items, getData: (type) => (type === 'text/plain' ? text : '') };
}

/** A page with one session in it. done: the paste has come to its end. */
function page(t, { signals = {}, screen = BOX, settled = true, api = {} } = {}) {
  const seen = { typed: [], pasted: [], notes: [], calls: [] };
  const entry = {
    session: { sessionId: 's1' }, closed: false,
    terminal: { input: (d) => seen.typed.push(d), paste: (d) => seen.pasted.push(d), element: { listeners: {}, addEventListener(name, fn) { this.listeners[name] = fn; } } },
  };
  const now = { screen, entry };
  const call = (name, answer) => async (...args) => { seen.calls.push(name); return (api[name] || answer)(...args); };
  const globals = {
    window: {
      PromptScreen,
      PromptTyping: { settled: async () => settled },
      TypingTurn: require('../test-support/free-turn').TypingTurn,
      api: {
        getPathForFile: (f) => f.path,
        sessionPasteHow: call('how', () => ({ key: '\x1bv' })),
        sessionPastePaths: call('paths', (id, paths) => ({ text: paths.join(' ') })),
        sessionPastePicture: call('picture', () => ({ text: "'/p.png'", note: 'saved' })),
      },
    },
    openSessions: new Map([['s1', entry]]),
    handoffScreenRead: () => now.screen, sessionSignals: new Map([['s1', signals]]),
    showCopyNote: (text) => seen.notes.push(text),
  };
  for (const [name, value] of Object.entries(globals)) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    globalThis[name] = value;
    t.after(() => (before ? Object.defineProperty(globalThis, name, before) : delete globalThis[name]));
  }
  return { entry, seen, now };
}

test('files come first, then text, then a picture alone', (t) => {
  page(t);
  const read = (what) => SessionPaste.readClipboard(clipboard(what));
  assert.deepEqual(read({ text: 'a.png', files: [file('/x/a.png'), file('/x/b')] }), { kind: 'files', paths: ['/x/a.png', '/x/b'] });
  assert.equal(read({ text: 'cells', files: [file('')] }).kind, 'text');
  assert.equal(read({ files: [file('')] }).kind, 'picture');
});

test('what cannot be read has a reason', (t) => {
  page(t);
  const why = (what) => SessionPaste.readClipboard(clipboard(what)).why;
  assert.match(why({ files: [null] }), /picture cannot be read/);
  assert.match(why({ files: [file('', { size: 0 })] }), /picture cannot be read/);
  assert.match(why({ types: ['text/plain'] }), /another program/);
  assert.match(why({}), /Nothing to paste/);
});

test('text goes on to xterm; a picture and an empty clipboard do not', (t) => {
  const { entry, seen } = page(t);
  SessionPaste.attach(entry);
  const { paste, mousedown } = entry.terminal.element.listeners;
  const fire = (what, timeStamp = 5000) => {
    let stopped = 0;
    paste({ timeStamp, clipboardData: clipboard(what), preventDefault: () => { stopped++; }, stopPropagation: () => { stopped++; } });
    return stopped;
  };
  assert.equal(fire({ text: 'hello' }), 0);
  assert.equal(fire({}), 2);
  assert.equal(seen.notes.length, 1);
  mousedown({ button: 1, timeStamp: 6000 });
  assert.equal(fire({}, 6010), 0, 'an empty selection pasted with the middle button');
  assert.equal(seen.notes.length, 1);
});

test('a picture is the key in a Claude session, and no file is made', async (t) => {
  const { entry, seen } = page(t);
  await SessionPaste.pastePicture(entry, file(''));
  assert.deepEqual([seen.typed, seen.pasted, seen.notes, seen.calls], [['\x1bv'], [], [], ['how']]);
});

test('elsewhere it is saved and its path pasted, without Enter', async (t) => {
  const { entry, seen } = page(t, { api: { how: () => ({ save: true }) } });
  await SessionPaste.pastePicture(entry, file(''));
  assert.deepEqual([seen.typed, seen.pasted, seen.notes], [[], ["'/p.png'"], ['saved']]);
});

test('nothing is typed into a question, nor when one comes up meanwhile', async (t) => {
  const { entry, seen, now } = page(t, { screen: QUESTION, api: { how: () => { now.screen = QUESTION; return { key: '\x1bv' }; } } });
  await SessionPaste.pastePicture(entry, file(''));
  assert.deepEqual(seen.calls, [], 'not even asked');
  await SessionPaste.pastePaths(entry, ['/a']);
  now.screen = BOX;
  await SessionPaste.pastePicture(entry, file(''));
  assert.deepEqual([seen.typed, seen.pasted], [[], []]);
  assert.equal(seen.notes.length, 3);
  for (const note of seen.notes) assert.match(note, /asking you something/);
});

test('nothing is typed when the screen does not come to rest, or the session went away', async (t) => {
  const { entry, seen } = page(t, { settled: false });
  await SessionPaste.pastePaths(entry, ['/a']);
  assert.match(seen.notes[0], /prints too much/);
  globalThis.openSessions.delete('s1');
  await SessionPaste.pastePaths(entry, ['/a']);
  assert.match(seen.notes[1], /another window/);
  assert.deepEqual(seen.pasted, []);
});

test('a very large picture is refused before it is read', async (t) => {
  const { entry, seen } = page(t);
  await SessionPaste.pastePicture(entry, { size: 60 * 1048576, arrayBuffer: () => assert.fail('read') });
  assert.match(seen.notes[0], /too large \(60 MB, at most 50\)/);
  assert.deepEqual(seen.calls, []);
});

test('a reason of the main process is shown, and a fault gets a plain one', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { entry, seen } = page(t, { api: { paths: () => ({ error: 'Not pasted: because.' }), how: () => { throw new Error('ipc'); } } });
  await SessionPaste.pastePaths(entry, ['/a']);
  await SessionPaste.pastePicture(entry, file(''));
  assert.deepEqual(seen.notes, ['Not pasted: because.', 'Not pasted: something went wrong. Try again.']);
});

test('dropped files give all their paths, or a reason when one has none', async (t) => {
  const { entry, seen } = page(t);
  await SessionPaste.dropFiles(entry, [file('/a'), file('/b')]);
  await SessionPaste.dropFiles(entry, [file('/a'), file('')]);
  assert.deepEqual(seen.pasted, ['/a /b']);
  assert.match(seen.notes[0], /not a file on the disk/);
});

test('another part of the app types: a file waits for it, or a note says why it was not pasted; the turn is given back', async (t) => {
  const { entry, seen, now } = page(t);
  const given = [];
  let free = null;
  window.TypingTurn = { take: async () => { await new Promise((resolve) => { free = resolve; }); return { ok: true, why: '', give: (typed) => given.push(typed), isOld: () => false }; } };
  const later = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => setImmediate(resolve)); };
  let done = SessionPaste.pastePaths(entry, ['/x/a']);
  await later();
  assert.deepEqual(seen.pasted, []);
  free();
  await done;
  assert.deepEqual([seen.pasted, given], [['/x/a'], [true]]);

  done = SessionPaste.pastePaths(entry, ['/x/b']);
  await later();
  now.screen = QUESTION; // while it waited
  free();
  await done;
  assert.deepEqual([seen.pasted.length, given], [1, [true, false]]);
  assert.match(seen.notes.at(-1), /asking you something/);

  now.screen = BOX;
  window.TypingTurn = { take: async () => ({ ok: false, why: 'Switchboard is typing.', give() {} }) };
  await SessionPaste.pastePaths(entry, ['/x/c']);
  assert.deepEqual([seen.pasted.length, seen.notes.at(-1)], [1, 'Not pasted. Switchboard is typing.']);

  window.TypingTurn = { take: async () => ({ ok: true, why: '', give() {}, isOld: () => true }) };
  await SessionPaste.pastePaths(entry, ['/x/d']);
  assert.equal(seen.pasted.length, 1);
  assert.match(seen.notes.at(-1), /stood still/);
});

test('a path put behind a word keeps apart from it, and one behind "=" does not', async (t) => {
  const { entry, seen, now } = page(t);
  const put = async (typed, options) => {
    now.screen = { rows: ['', RULE, `\u276f ${typed}`.trimEnd(), RULE, ''], cursorX: 2 + typed.length, cursorY: 2 };
    await SessionPaste.pastePaths(entry, ['/a'], '', options);
    return seen.pasted.at(-1);
  };
  const isApart = true;
  assert.equal(await put('look at', { isApart }), ' /a');
  assert.equal(await put('look at ', { isApart }), '/a');
  assert.equal(await put('', { isApart }), '/a');
  assert.equal(await put('--file=', { isApart }), '/a');
  assert.equal(await put('look at'), '/a', 'a file that is dropped goes where it is dropped');
});

test('a question that is announced and not drawn yet gets nothing typed into it', async (t) => {
  const { entry, seen } = page(t, { signals: { needsYou: true } });
  await SessionPaste.pastePaths(entry, ['/x/a.js'], 'line 3: ', { isApart: true });
  assert.deepEqual([seen.pasted, seen.notes], [[], ['Not pasted: the session is asking you something. Answer it first.']]);
  entry.session.type = 'terminal';
  await SessionPaste.pastePaths(entry, ['/x/a.js']);
  assert.equal(seen.pasted.length, 1);
});
