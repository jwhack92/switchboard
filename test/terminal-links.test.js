'use strict';
// public/terminal-links.js against a real xterm buffer: what is read as a file
// reference, and what a link does with the answer main gives for it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { Terminal } = require('@xterm/xterm');
const { findFileReferences, createFileLinkProvider, createLinkHandler, formatTarget } = require('../public/terminal-links');
const { parseTerminalFileReference } = require('../terminal-file-links');
const { osc7Folder, watchTerminalFolder, linkContext } = require('../public/terminal-manager');

const references = (text) => findFileReferences(text).map(match => match.reference);

test('full paths, home paths, quoting and locations are found, with their text ranges', () => {
  const text = 'Saved to /work/daily.md. See (/work/app.js:12:3), `~/My Report.md` and [notes](</work/My Notes.md>).';
  const matches = findFileReferences(text);
  assert.deepEqual(matches.map(m => m.reference), ['/work/daily.md', '/work/app.js:12:3', '~/My Report.md', '/work/My Notes.md']);
  for (const match of matches) assert.equal(text.slice(match.start, match.end), match.reference);
  assert.deepEqual(references('Open C:\\work\\file.ts:2 or ~\\notes.md or /work/a(b).js.'), ['C:\\work\\file.ts:2', '~\\notes.md', '/work/a(b).js']);
  assert.deepEqual(references("It's saved in /work/app.js, isn't it?"), ['/work/app.js']);
  assert.deepEqual(references('See /work/node_modules/@scope/pkg/index.js.'), ['/work/node_modules/@scope/pkg/index.js']);
});

test('relative references are found, web addresses, emails and other schemes are not', () => {
  assert.deepEqual(references('plan.md plan.txt ./plan.md ../plan.md src/app.js README:3 [plan](plan.md)'),
    ['plan.md', 'plan.txt', './plan.md', '../plan.md', 'src/app.js', 'README:3', 'plan.md']);
  assert.deepEqual(references('public/a.js:300-320 main.js ..\\lib\\a.js a/src/x.js x.js#L10-L20 .gitignore Makefile'),
    ['public/a.js:300-320', 'main.js', '..\\lib\\a.js', 'a/src/x.js', 'x.js#L10-L20', '.gitignore', 'Makefile']);
  assert.deepEqual(references('https://example.com/path/file.md user@example.com javascript:alert(1) --config=/work/file.md ordinary prose'), []);
  assert.deepEqual(references('user@host.com --file=x.md and 3.5 1/2 //server/x.js \\\\server\\x.js \\n src/*.js mailto:a.md ... e.g'),
    ['e.g']);
  assert.deepEqual(references('vscode://file/tmp/app.js:2 file:///tmp/app.js'), ['vscode://file/tmp/app.js:2', 'file:///tmp/app.js']);
});

test('a tool line, a mention and a diff path give the right text range', () => {
  for (const [text, expected] of [
    ['Update(src/app.js)', 'src/app.js'],
    ['  Read(C:\\w\\a.js)', 'C:\\w\\a.js'],
    ['Update(src/app.js).', 'src/app.js'],
    ['Read(C:\\w\\a.js, lines 1-20)', 'C:\\w\\a.js'],
    ['Write(main.js:12)', 'main.js:12'],
    ['Read(/work/a(b).js)', '/work/a(b).js'],
    ['@src/a.js', '@src/a.js'],
    ['@README.md', '@README.md'],
    ['diff b/src/a.js', 'b/src/a.js'],
    ['a(1).js', 'a(1).js'],
  ]) {
    const matches = findFileReferences(text);
    assert.deepEqual(matches.map(m => m.reference), [expected], text);
    assert.equal(text.slice(matches[0].start, matches[0].end), expected, text);
  }
  assert.deepEqual(references('parse(value) Bash(npm test)'), []);
});

test('formatTarget shows a range, and one path per line for choices', () => {
  assert.equal(formatTarget({ filePath: '/w/a.js' }), '/w/a.js');
  assert.equal(formatTarget({ filePath: '/w/a.js', line: 3, column: 1 }), '/w/a.js:3:1');
  assert.equal(formatTarget({ filePath: '/w/a.js', line: 300, column: 1, endLine: 320 }), '/w/a.js:300-320');
  assert.equal(formatTarget({ filePath: '/w/a.js', line: 300, column: 5, endLine: 320 }), '/w/a.js:300:5-320');
  assert.equal(formatTarget({ choices: [{ filePath: '/w/a.js', line: 2, column: 1, endLine: 4 }, { filePath: '/x/a.js' }] }),
    '/w/a.js:2-4\n/x/a.js');
});

function setup(t, cols = 80) {
  const terminal = new Terminal({ cols, rows: 8, allowProposedApi: true });
  const session = { sessionId: 'session-one' };
  const calls = [], opened = [], tooltips = [], chosen = [];
  const dependencies = { getSession: () => session,
    getContext: () => ({ sessionId: session.sessionId }),
    resolve: async (list, context) => { calls.push({ list, context }); return list.map(reference => reference.includes('missing') ? null : { filePath: reference }); },
    openFile: (...args) => opened.push(args),
    chooseFile: (event, answer, open) => chosen.push({ event, answer, open }),
    showTooltip: (_event, text) => tooltips.push(text), hideTooltip: () => tooltips.push(null),
  };
  const provider = createFileLinkProvider(terminal, dependencies);
  t.after(() => { provider.dispose(); terminal.dispose(); });
  return { terminal, session, calls, opened, tooltips, chosen, dependencies, provider,
    write: text => new Promise(resolve => terminal.write(text, resolve)),
    links: (y, from = provider) => new Promise(resolve => from.provideLinks(y, resolve)),
  };
}

test('a wrapped path has one range, shows its destination and opens under the session id of the click', async t => {
  const s = setup(t, 18);
  await s.write('Saved to /work/daily-runs/2026-09-09.md.');
  const [link] = await s.links(1);
  assert.equal(link.text, '/work/daily-runs/2026-09-09.md');
  assert.deepEqual(link.range, { start: { x: 10, y: 1 }, end: { x: 3, y: 3 } });
  assert.deepEqual((await s.links(2))[0].range, link.range);
  assert.equal(s.calls.length, 1);
  assert.deepEqual(s.calls[0].context, { sessionId: 'session-one' });
  link.hover({});
  assert.equal(s.tooltips.at(-1), '/work/daily-runs/2026-09-09.md');
  s.session.sessionId = 'real-id';
  link.activate();
  assert.deepEqual(s.opened[0], ['real-id', '/work/daily-runs/2026-09-09.md', { filePath: '/work/daily-runs/2026-09-09.md' }]);
  assert.equal(s.tooltips.at(-1), null);
});

test('link ranges use display cells for wide and combining characters', async t => {
  const s = setup(t);
  await s.write('測 e\u0301 /src/app.js');
  assert.deepEqual((await s.links(1))[0].range, { start: { x: 6, y: 1 }, end: { x: 16, y: 1 } });
  const wrapped = setup(t, 10);
  await wrapped.write('prefix: /測/file.md');
  const [link] = await wrapped.links(2);
  assert.equal(link.text, '/測/file.md');
  assert.deepEqual(link.range, { start: { x: 9, y: 1 }, end: { x: 10, y: 2 } });
  const tool = setup(t);
  await tool.write('Update(src/app.js)');
  assert.deepEqual((await tool.links(1))[0].range, { start: { x: 8, y: 1 }, end: { x: 17, y: 1 } });
});

test('relative files are checked on hover and a missing path is not linked', async t => {
  const s = setup(t);
  await s.write('plan.md plan.txt ./plan.md');
  assert.equal(s.calls.length, 0, 'writing terminal output does not resolve files');
  assert.equal((await s.links(1)).length, 3);
  assert.equal(s.calls.length, 1);
  await s.write('\r\n/missing.md\r\n/work/notes.md');
  assert.deepEqual(await s.links(2), []);
  assert.equal((await s.links(3))[0].text, '/work/notes.md');
});

test('the limit of 32 counts the references of the hovered row only', async t => {
  const s = setup(t, 20);
  await s.write(`${Array.from({ length: 40 }, (_, i) => `f${i}.js`).join(' ')} last.js`);
  let row = 1;
  while (s.terminal.buffer.active.getLine(row)?.isWrapped) row++;
  assert.ok((await s.links(row)).some(link => link.text === 'last.js'));
  assert.ok(s.calls.every(call => call.list.length <= 32));
});

test('choices open nothing until one is picked, and a changed context asks again', async t => {
  const s = setup(t);
  const answer = { choices: [
    { filePath: '/session/plan.md', label: 'Current folder', line: 3, column: 1 },
    { filePath: '/project/plan.md', label: 'Project folder', line: 3, column: 1 },
  ] };
  let calls = 0;
  s.dependencies.resolve = async () => { calls++; return [answer]; };
  const provider = createFileLinkProvider(s.terminal, s.dependencies);
  t.after(() => provider.dispose());
  await s.write('plan.md:3');
  const [link] = await s.links(1, provider);
  await s.links(1, provider);
  assert.equal(calls, 1, 'hover checks are cached');
  link.hover({});
  assert.equal(s.tooltips.at(-1), '/session/plan.md:3:1\n/project/plan.md:3:1');
  const click = { clientX: 10, clientY: 20 };
  link.activate(click);
  assert.equal(s.opened.length, 0);
  assert.equal(s.chosen[0].event, click);
  assert.equal(s.chosen[0].answer, answer);
  s.session.sessionId = 'rekeyed';
  s.chosen[0].open(answer.choices[1]);
  assert.deepEqual(s.opened, [['rekeyed', '/project/plan.md', answer.choices[1]]]);
  await s.links(1, provider);
  assert.equal(calls, 2, 'a new session id is a new context');
});

test('an answer that arrives after the context changed is dropped', async t => {
  const s = setup(t);
  let finish;
  s.dependencies.resolve = () => new Promise(resolve => { finish = resolve; });
  const provider = createFileLinkProvider(s.terminal, s.dependencies);
  t.after(() => provider.dispose());
  await s.write('notes.md');
  const pending = s.links(1, provider);
  await new Promise(resolve => setImmediate(resolve));
  s.session.sessionId = 'other';
  finish([{ filePath: '/work/notes.md' }]);
  assert.equal(await pending, undefined, 'not known, which is another thing than none');

  const handler = createLinkHandler(s.dependencies);
  t.after(() => handler.dispose());
  s.tooltips.length = 0;
  const hover = handler.hover({}, 'notes.md');
  await new Promise(resolve => setImmediate(resolve));
  s.session.sessionId = 'third';
  finish([{ filePath: '/work/notes.md' }]);
  await hover;
  assert.deepEqual(s.tooltips.filter(Boolean), []);
  const click = handler.activate({}, 'other.md');
  await new Promise(resolve => setImmediate(resolve));
  s.session.sessionId = 'fourth';
  finish([{ filePath: '/work/other.md' }]);
  await click;
  assert.deepEqual(s.opened, []);
});

test('an absolute path does not wait for a relative name that is slow to look up', async t => {
  const s = setup(t);
  const finish = [];
  s.dependencies.resolve = (list) => new Promise(resolve => {
    const answer = () => resolve(list.map(reference => ({ filePath: reference })));
    if (list.some(reference => reference.startsWith('slow'))) finish.push(answer); else answer();
  });
  const provider = createFileLinkProvider(s.terminal, s.dependencies);
  t.after(() => provider.dispose());
  await s.write('/work/a.js slow.js\r\n/work/b.js slower.js');
  const replies = [];
  provider.provideLinks(1, links => replies.push(links.map(link => link.text)));
  await new Promise(resolve => setTimeout(resolve, 200));
  assert.deepEqual(replies, [['/work/a.js']]);
  finish.shift()();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(replies, [['/work/a.js'], ['/work/a.js', 'slow.js']], 'then the whole line');

  replies.length = 0;
  provider.provideLinks(2, links => replies.push(links.map(link => link.text)));
  await new Promise(resolve => setTimeout(resolve, 200));
  await s.links(1, provider);
  finish.splice(0).forEach(answer => answer());
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(replies.length, 1, 'xterm keeps one line: a late answer for another one is dropped');
});

test('a name that was not found in time is no link, and its OSC tooltip says so', async t => {
  const s = setup(t);
  s.dependencies.resolve = async list => list.map(() => ({ choices: [], partial: true }));
  const provider = createFileLinkProvider(s.terminal, s.dependencies);
  const handler = createLinkHandler(s.dependencies);
  t.after(() => { provider.dispose(); handler.dispose(); });
  await s.write('notes.md');
  assert.deepEqual(await s.links(1, provider), []);
  await handler.hover({}, 'notes.md');
  assert.equal(s.tooltips.at(-1), 'Not found before the search stopped: notes.md');
});

test('late validation cannot link replaced output or revive a disposed provider', async t => {
  const s = setup(t);
  let finish;
  s.dependencies.resolve = () => new Promise(resolve => { finish = resolve; });
  const provider = createFileLinkProvider(s.terminal, s.dependencies);
  t.after(() => provider.dispose());
  await s.write('/work/notes.md');
  const pending = s.links(1, provider);
  await new Promise(resolve => setImmediate(resolve));
  await s.write('\r\x1b[2K/work/changed.txt');
  finish([{ filePath: '/work/notes.md' }]);
  assert.equal(await pending, undefined, 'not known, which is another thing than none');
  const closing = s.links(1, provider);
  await new Promise(resolve => setImmediate(resolve));
  provider.dispose();
  finish([{ filePath: '/work/changed.txt' }]);
  assert.equal(await closing, undefined);
});

test('OSC file links share the resolved hover target with clicks and web links stay external', async () => {
  const calls = [], tooltips = [];
  const session = { sessionId: 'claude' };
  const handler = createLinkHandler({
    getSession: () => session,
    getContext: () => ({ sessionId: session.sessionId }),
    resolve: async (list, context) => { calls.push(['resolve', list, context]); return [{ filePath: '/project/plan.md', line: 12, column: 3 }]; },
    openFile: (...args) => calls.push(['file', ...args]),
    openExternal: uri => calls.push(['web', uri]),
    showTooltip: (_event, text) => tooltips.push(text), hideTooltip() {},
  });
  const uri = 'vscode://file/project/plan.md:12:3';
  await handler.hover({}, uri);
  assert.equal(tooltips.at(-1), '/project/plan.md:12:3');
  await handler.activate({}, uri);
  assert.deepEqual(calls.at(-1), ['file', 'claude', '/project/plan.md', { filePath: '/project/plan.md', line: 12, column: 3 }]);
  assert.equal(calls.filter(c => c[0] === 'resolve').length, 1);
  session.sessionId = 'rekeyed';
  await handler.activate({}, uri);
  assert.equal(calls.filter(c => c[0] === 'resolve').length, 2, 'the context is part of the cache key');
  assert.equal(calls.at(-1)[1], 'rekeyed');
  await handler.hover({}, 'https://example.com');
  assert.equal(tooltips.at(-1), 'https://example.com');
  await handler.activate({}, 'https://example.com');
  assert.deepEqual(calls.at(-1), ['web', 'https://example.com']);
  await handler.activate({}, 'plan.md');
  assert.equal(calls.at(-1)[0], 'file', 'relative OSC targets use the same resolver');
  const before = calls.length;
  await handler.activate({}, 'command:do-something');
  assert.equal(calls.length, before);
  handler.dispose();
});

test('an OSC link with several matches opens the chooser', async () => {
  const opened = [], chosen = [];
  const answer = { choices: [{ filePath: '/a/x.md' }, { filePath: '/b/x.md' }] };
  const handler = createLinkHandler({
    getSession: () => ({ sessionId: 'one' }), resolve: async () => [answer],
    openFile: (...args) => opened.push(args), openExternal() {}, showTooltip() {}, hideTooltip() {},
    chooseFile: (_event, found, open) => chosen.push({ found, open }),
  });
  await handler.activate({}, 'x.md');
  assert.equal(opened.length, 0);
  assert.equal(chosen[0].found, answer);
  chosen[0].open(answer.choices[0]);
  assert.deepEqual(opened, [['one', '/a/x.md', answer.choices[0]]]);
  handler.dispose();
});

test('asynchronous OSC hover cannot leave a tooltip after leaving, clicking or disposal', async () => {
  const shown = [];
  let finish;
  const handler = createLinkHandler({
    getSession: () => ({ sessionId: 'one' }),
    resolve: () => new Promise(resolve => { finish = resolve; }),
    openFile() {}, openExternal() {}, hideTooltip() {},
    showTooltip: (_event, text) => shown.push(text),
  });
  const hover = handler.hover({}, 'file:///project/plan.md');
  await new Promise(resolve => setImmediate(resolve));
  handler.leave();
  finish([{ filePath: '/project/plan.md' }]);
  await hover;
  assert.deepEqual(shown, []);
  const next = handler.hover({}, 'file:///project/other.md');
  await new Promise(resolve => setImmediate(resolve));
  handler.dispose();
  finish([{ filePath: '/project/other.md' }]);
  await next;
  assert.deepEqual(shown, []);
});

test('an unavailable OSC file target has a tooltip and opens nothing', async () => {
  let shown;
  const handler = createLinkHandler({
    getSession: () => ({ sessionId: 'one' }), resolve: async () => [null],
    openFile() { assert.fail('Must not open an unavailable target'); }, openExternal() {}, hideTooltip() {},
    showTooltip: (_event, text) => { shown = text; },
  });
  await handler.hover({}, 'file:///missing/plan.md');
  assert.equal(shown, 'File unavailable: file:///missing/plan.md');
  await handler.activate({}, 'file:///missing/plan.md');
  handler.dispose();
});

// A terminal that has read one OSC 7 report.
async function reported(t, { type, report, windows = true }) {
  const terminal = new Terminal({ cols: 80, rows: 8, allowProposedApi: true });
  t.after(() => terminal.dispose());
  const entry = { session: { sessionId: 'one', type } };
  watchTerminalFolder(terminal, entry, windows);
  await new Promise(resolve => terminal.write(`\x1b]7;${report}\x07`, resolve));
  return linkContext(entry);
}

test('OSC 7 names the folder of a plain terminal and is ignored for a Claude session', async t => {
  const report = 'file://host/C:/work/my%20app';
  assert.deepEqual(await reported(t, { type: 'terminal', report }), { sessionId: 'one', cwd: 'C:/work/my app' });
  assert.deepEqual(await reported(t, { type: undefined, report }), { sessionId: 'one' });
  assert.deepEqual(await reported(t, { type: 'terminal', report: 'file:///C:\\work' }), { sessionId: 'one', cwd: 'C:/work' });
  assert.deepEqual(await reported(t, { type: 'terminal', report: 'file://host/work/app', windows: false }),
    { sessionId: 'one', cwd: '/work/app' });
});

test('OSC 7 without a drive letter on Windows, or not a local file URL, is ignored', () => {
  for (const report of ['file://srv/share/x', 'file:////srv/share', 'file:///%5C%5Csrv%5Cshare', 'file://host/home/me',
    'https://host/C:/work', 'C:\\work', 'file:///C:/a%00b', 'file:///C:/%E0%A4%A', '']) {
    assert.equal(osc7Folder(report, true), null, report);
  }
  assert.equal(osc7Folder('file:////srv/share', false), null);
});

test('the terminal gives both kinds of link the session context and the chooser', () => {
  const root = path.join(__dirname, '..', 'public');
  const manager = fs.readFileSync(path.join(root, 'terminal-manager.js'), 'utf8');
  assert.ok(manager.includes('getContext: () => linkContext(entry),'));
  assert.ok(manager.includes('resolve: (references, context) => window.api.resolveTerminalFiles(references, context),'));
  assert.ok(manager.includes('chooseFile: (event, answer, open) => window.FileRefs?.chooseFile(event, answer, open),'));
  assert.ok(manager.includes("watchTerminalFolder(terminal, entry, window.api.platform === 'win32')"));
  const page = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  assert.match(page, /<script defer src="terminal-links\.js"><\/script>\r?\n\s*<script defer src="file-refs\.js"><\/script>/);
});

const files = (reference, options) => parseTerminalFileReference(reference, { hostname: 'Harbor-PC', home: '/home/x', ...options }).map((t) => t.filePath);

test('a file link with the name of this computer is a local file, one with another name is not', () => {
  const linux = { platform: 'linux' };
  assert.deepEqual(files('file://harbor-pc/tmp/a%20b.txt', linux), ['/tmp/a b.txt']);
  assert.deepEqual(files('file://Harbor-PC/tmp/a.txt', linux), ['/tmp/a.txt']);
  assert.deepEqual(files('file://localhost/tmp/a.txt', linux), ['/tmp/a.txt']);
  assert.deepEqual(files('file:///tmp/a.txt', linux), ['/tmp/a.txt']);
  const windows = { platform: 'win32' };
  assert.deepEqual(files('file://harbor-pc/C:/work/a.txt', windows), ['C:\\work\\a.txt']);
  for (const options of [linux, windows]) {
    assert.deepEqual(files('file://other/share/a.txt', options), []);
    assert.deepEqual(files('file://harbor-pc//other/share/a.txt', options), [], 'nothing on the network');
    assert.deepEqual(files('file://harbor-pc:80/tmp/a.txt', options), []);
  }
});

test('dragging over a part of a path selects it and opens nothing, a click opens it', async () => {
  const terminal = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
  await new Promise((done) => terminal.write('see /tmp/note.txt', done));
  let selected = true;
  terminal.hasSelection = () => selected;
  const opened = [];
  const provider = createFileLinkProvider(terminal, {
    getSession: () => ({ sessionId: 's' }), resolve: async (refs) => refs.map((filePath) => ({ filePath })),
    openFile: (id, file) => opened.push([id, file]),
  });
  const [link] = await new Promise((done) => provider.provideLinks(1, done));
  link.activate();
  assert.deepEqual(opened, []);
  selected = false;
  link.activate();
  assert.deepEqual(opened, [['s', '/tmp/note.txt']]);
});
