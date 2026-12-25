'use strict';
// The channel of a question to the knowledge base (ask-notes-ipc.js), with real notes, the real start of
// programs, and test-support/ask-notes-cli.js in place of claude and of the search tool.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { registerAskNotes, forgetTool, ASK_NOTES } = require('../ask-notes-ipc');
const { createKnowledgeIndex } = require('../knowledge-index');
const { createLinkIndex } = require('../link-index');
const { cut, load } = require('../test-support/source-cut');

const STANDIN = path.join(__dirname, '..', 'test-support', 'ask-notes-cli.js');

async function setup(t, { stored = null, projects = [] } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-askipc-')));
  const at = (...parts) => path.join(root, ...parts);
  for (const [name, text] of Object.entries({
    'app/notes/a.md': '# Pumps\n\nThe pump is blue.\n', 'app/notes/README.md': '# Rules\n', 'other/b.md': '# Paint\n\nThe wall is blue.\n',
    'app/notes/_kb/kb.py': 'a.md  (1 of 1 words)\n    Pumps: about pumps\n    matching lines: 3\n',
  })) { fs.mkdirSync(path.dirname(at(name)), { recursive: true }); fs.writeFileSync(at(name), text); }
  const log = { info() {}, warn: (text) => h.warned.push(text), error() {} };
  const folders = [at('app', 'notes'), at('other')];
  const knowledge = createKnowledgeIndex({
    links: createLinkIndex({ projectsDir: at('none') }), handoffsDir: at('none'), plansDir: at('none'), folders: () => folders,
    projectName: () => '', entryIds: () => [], deleteRows() {}, writeRows() {}, changed() {}, log,
  });
  await knowledge.refresh();
  let handler = null;
  const sender = Object.assign(new EventEmitter(), { id: 7, isDestroyed: () => false, send: (channel, event) => { assert.equal(channel, 'ask-notes-said'); h.told.push(event); sender.emit('told'); } });
  const h = { events: [], messages: [], at, folders, knowledge, sender, told: [], warned: [], ended: [], isHalted: false, claude: process.execPath, settings: new Map(stored ? [[ASK_NOTES, stored(at)]] : []) };
  const { spawn } = require('../spawn-off-main');
  h.ask = (verb, data, from = sender) => handler({ sender: from }, verb, data);
  h.asked = registerAskNotes({
    ipcMain: { handle: (channel, fn) => { assert.equal(channel, 'ask-notes'); handler = fn; } }, log, knowledge,
    getSetting: (key) => h.settings.get(key) ?? null, setSetting: (key, value) => h.settings.set(key, value),
    driverStore: { isHalted: () => ({ halted: h.isHalted, reason: 'by hand' }), appendEvent: (...event) => h.events.push(event), paths: () => ({ dir: at() }) },
    custody: { endChild: (child) => { h.ended.push(child.pid); child.kill('SIGKILL'); }, unregister() {} },
    findRows: (_type, [word]) => folders.filter((dir) => fs.existsSync(dir)).flatMap((dir) => fs.readdirSync(dir).filter((name) => name.endsWith('.md')).map((name) => path.join(dir, name))).filter((file) => fs.readFileSync(file, 'utf8').toLowerCase().includes(word)),
    projectFolders: () => projects.map((name) => at(name)), env: process.env, home: at(),
    claudeProgram: () => h.claude, programs: [{ file: process.execPath, before: [STANDIN] }],
    // The registry of running programs has tests of its own (driver-custody.test.js).
    spawn: (file, args, { record, ...options }) => { h.record = record; h.args = args; h.cwd = options.cwd;
      const child = spawn(file, [STANDIN, 'claude', ...args], options);
      const write = child.stdin.write.bind(child.stdin);
      child.stdin.write = (text) => { h.messages.push(JSON.parse(text).message.content); return write(text); };
      return child;
    },
  });
  /** The events of a question up to its end. */
  h.until = async (askId) => {
    for (;;) {
      const mine = h.told.filter((event) => event.askId === askId);
      if (['done', 'failed', 'stopped'].includes(mine.at(-1)?.kind)) return mine;
      await new Promise((resolve) => sender.once('told', resolve));
    }
  };
  t.after(async () => { h.asked.shutdown(); knowledge.close(); await new Promise((resolve) => setTimeout(resolve, 200)); fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  return h;
}

test('what the page is told at first, and what it may change', async (t) => {
  const h = await setup(t);
  const [notes, other] = h.folders;
  const first = await h.ask('state', {});
  assert.deepEqual(first, {
    ok: true, folders: [{ path: notes, name: 'notes', hasTool: true }, { path: other, name: 'other', hasTool: false }], folder: notes, usesTool: false,
    model: 'claude-haiku-5-5', models: [{ id: 'claude-haiku-5-5', name: 'Haiku 5.5' }, { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' }, { id: 'claude-opus-5-6', name: 'Opus 5.6' }],
    isAuto: true, canAnswer: true, why: '',
  });
  assert.equal((await h.ask('set', { usesTool: true })).usesTool, true);
  assert.deepEqual(h.settings.get(ASK_NOTES), { toolFolders: [notes], model: 'claude-haiku-5-5', isAuto: true });
  const now = await h.ask('set', { folder: other, model: 'claude-sonnet-5-6', isAuto: false });
  assert.deepEqual([now.folder, now.usesTool, now.model, now.isAuto], [other, false, 'claude-sonnet-5-6', false], 'allowed for one folder only');
  assert.equal((await h.ask('set', { folder: notes })).usesTool, true);
  assert.equal((await h.ask('set', { usesTool: false })).usesTool, false);
  const kept = JSON.stringify(h.settings.get(ASK_NOTES));
  for (const bad of [{ folder: h.at() }, { folder: null }, { model: 'x' }, { usesTool: 'yes' }, { isAuto: 1 }, { folder: other, usesTool: true }]) {
    const { ok, error } = await h.ask('set', bad);
    assert.equal(ok, false, JSON.stringify(bad));
    assert.match(error, /^[A-Z].*\.$/);
  }
  assert.equal(JSON.stringify(h.settings.get(ASK_NOTES)), kept);
});

test('no claude, all starts stopped, no knowledge folder', async (t) => {
  const h = await setup(t);
  h.claude = 'claude';
  assert.deepEqual([(await h.ask('state')).canAnswer, (await h.ask('state')).why], [false, 'Claude Code was not found on this computer.']);
  h.claude = process.execPath;
  h.isHalted = true;
  assert.equal((await h.ask('state')).canAnswer, false);
  fs.renameSync(h.at('app', 'notes'), h.at('app', 'away'));
  await h.knowledge.refresh();
  assert.deepEqual([(await h.ask('find', { question: 'pump' })).notes, (await h.ask('find', { question: 'pump' })).why], [[], 'This folder does not answer now.'], 'not that no note has it');
  h.folders.length = 0;
  assert.equal((await h.ask('state')).folder, null);
  assert.deepEqual(await h.ask('find', { question: 'x' }), { ok: false, error: 'There is no knowledge folder yet.' });
});

test('the search tool runs only where it was allowed, and a setting that names another folder allows nothing', async (t) => {
  const h = await setup(t, { stored: (at) => ({ folder: at('app'), toolFolders: [at('app')] }) });
  const own = await h.ask('find', { question: 'Which pump is blue?' });
  assert.deepEqual([own.ok, own.by, own.why, own.notes.map((note) => note.title)], [true, 'app', '', ['Pumps']]);
  await h.ask('set', { usesTool: true });
  assert.deepEqual(await h.ask('find', { question: '--limit' }), { ok: true, notes: [{ path: h.at('app', 'notes', 'a.md'), title: 'Pumps', about: 'The pump is blue.', lines: [{ n: 3, text: 'The pump is blue.' }] }], by: 'tool', why: '' });
  h.isHalted = true;
  const stopped = await h.ask('find', { question: 'pump' });
  assert.deepEqual([stopped.by, stopped.why], ['app', 'All starts are stopped, so the search tool of this folder was not run. Switchboard looked itself.'], 'a stop is for this program too');
  h.isHalted = false;
  fs.rmSync(h.at('app', 'notes', '_kb', 'kb.py'));
  const gone = await h.ask('find', { question: 'pump' });
  assert.deepEqual([gone.by, gone.why, gone.notes.length], ['app', 'The search tool of this folder (_kb/kb.py) is not there any more. Switchboard looked itself.', 1]);
});

test('a folder that leaves the list takes the word for its search tool with it', async (t) => {
  const h = await setup(t);
  const [notes] = h.folders;
  await h.ask('set', { usesTool: true, model: 'claude-opus-5-6' });
  const settings = { getSetting: (key) => h.settings.get(key), setSetting: (key, value) => h.settings.set(key, value) };
  forgetTool(settings, h.at('other'));
  assert.equal((await h.ask('state')).usesTool, true);
  forgetTool(settings, notes);
  const now = await h.ask('state');
  assert.deepEqual([now.folder, now.usesTool, now.model], [notes, false, 'claude-opus-5-6']);
  h.settings.clear();
  forgetTool(settings, notes);
  assert.equal(h.settings.size, 0);
});

test('at most eight notes are found, and at most eight are given', async (t) => {
  const h = await setup(t);
  const files = Array.from({ length: 11 }, (_one, i) => h.at('app', 'notes', `n${i}.md`));
  for (const file of files) fs.writeFileSync(file, '# Valve\n\nThe valve is red.\n');
  await h.knowledge.refresh();
  assert.equal((await h.ask('find', { question: 'valve' })).notes.length, 8);
  await h.until((await h.ask('ask', { question: 'valve', notes: files })).askId);
  assert.equal(h.messages[0].match(/<note-/g).length, 8);
  await h.ask('set', { model: 'claude-opus-5-6' });
  await h.until((await h.ask('ask', { question: 'valve', notes: files.slice(3), isFollowUp: true })).askId);
  assert.equal(h.messages[1].match(/<note-/g).length, 8, 'also with those of before, which a new process gets again');
  fs.writeFileSync(h.at('app', 'notes', '_kb', 'kb.py'), files.map((file) => `${path.basename(file)}  (1 of 1 words)\n    matching lines: 3\n`).join(''));
  await h.ask('set', { usesTool: true });
  const { by, notes } = await h.ask('find', { question: 'valve' });
  assert.deepEqual([by, notes.length], ['tool', 8]);
});

test('the model of the settings and the folder that is asked reach the process', async (t) => {
  const h = await setup(t);
  await h.ask('set', { model: 'claude-sonnet-5-6', folder: h.folders[1] });
  await h.until((await h.ask('ask', { question: 'wall', notes: [h.at('other', 'b.md')] })).askId);
  assert.deepEqual([h.args[h.args.indexOf('--model') + 1], h.cwd, h.record.cwd], ['claude-sonnet-5-6', h.folders[1], h.folders[1]]);
});

test('a stop of all starts is written down when a question comes up against it, without the question', async (t) => {
  const h = await setup(t);
  h.isHalted = true;
  const { askId } = await h.ask('ask', { question: 'secretword', notes: [h.at('app', 'notes', 'a.md')] });
  assert.equal((await h.until(askId)).at(-1).kind, 'failed');
  assert.deepEqual(h.events, [['SPAWN_VETOED', { name: 'ask-notes-warm', reason: 'by hand' }]]);
  assert.deepEqual(h.warned, ['[ask-notes] Claude is not asked: all starts are stopped (by hand)']);
});

/** A long note whose lines 100 and 2800 are about two things. */
async function longNote(h) {
  const file = h.at('app', 'notes', 'long.md');
  fs.writeFileSync(file, Array.from({ length: 3000 }, (_one, i) => (i === 99 ? 'The gasket is green.' : i === 2799 ? 'The valve is red.' : `row ${i + 1}`)).join('\n'));
  await h.knowledge.refresh();
  return file;
}

test('a follow-up gets the other lines of a note that was given in part', async (t) => {
  const h = await setup(t);
  const notes = [await longNote(h)];
  await h.ask('find', { question: 'gasket' });
  await h.until((await h.ask('ask', { question: 'gasket', notes })).askId);
  await h.ask('find', { question: 'valve' });
  const events = await h.until((await h.ask('ask', { question: 'valve', notes, isFollowUp: true })).askId);
  assert.equal(events[0].count, 1);
  assert.ok(h.messages[0].includes('100: The gasket') && !h.messages[0].includes('2800: '));
  assert.ok(h.messages[1].includes('2800: The valve is red.') && !h.messages[1].includes('100: The gasket'));
});

test('a follow-up to a new process has the notes of before again', async (t) => {
  const h = await setup(t);
  const notes = [await longNote(h)];
  await h.until((await h.ask('ask', { question: 'gasket', notes })).askId);
  await h.ask('set', { model: 'claude-opus-5-6' });
  const events = await h.until((await h.ask('ask', { question: 'And why?', notes: [], isFollowUp: true })).askId);
  assert.equal(events[0].count, 1);
  assert.match(h.messages[1], /File: long\.md\n[^]*\n100: The gasket is green\.[^]*Asked: gasket/);
});

test('the lines are those of the question that is asked, whichever find ends last', async (t) => {
  const h = await setup(t);
  const notes = [await longNote(h)];
  await h.ask('find', { question: 'gasket' });
  await h.ask('find', { question: 'valve' }); // as a slow one that was begun before
  await h.until((await h.ask('ask', { question: 'gasket', notes })).askId);
  assert.ok(h.messages[0].includes('100: The gasket') && !h.messages[0].includes('2800: '));
});

test('a question, a follow-up and its sources, through a real process', async (t) => {
  const h = await setup(t);
  const note = h.at('app', 'notes', 'a.md');
  const { ok, askId } = await h.ask('ask', { question: 'Which color?', notes: [note, h.at('other', 'b.md'), '/etc/passwd', 5], isFollowUp: false });
  assert.equal(ok, true);
  const events = await h.until(askId);
  assert.deepEqual(events[0], { askId, kind: 'reading', count: 1 }, 'only the note of the folder that is asked');
  assert.deepEqual(events.at(-1), { askId, kind: 'done', text: 'Question 1, without what was before.', sources: [{ path: note, n: 2, to: 2 }], found: true });
  assert.ok(!h.args.join(' ').includes('Which color?'), 'not on the command line');
  assert.equal(h.record.tag, 'ask-notes-warm');
  const next = await h.ask('ask', { question: 'And why?', notes: [], isFollowUp: true });
  assert.equal((await h.until(next.askId)).at(-1).text, 'Question 2, without what was before.');
  await h.ask('stop', { askId: next.askId });
  assert.equal(h.ended.length, 0, 'it is over already: the process stays');
  await h.ask('end', {});
  assert.equal(h.ended.length, 1);
});

test('stop in the middle, a new one at once, and one that dies', async (t) => {
  const h = await setup(t);
  const notes = [h.at('app', 'notes', 'a.md')];
  const first = await h.ask('ask', { question: 'begins', notes });
  while (!h.told.some((event) => event.kind === 'text')) await new Promise((resolve) => h.sender.once('told', resolve));
  await h.ask('stop', { askId: first.askId });
  assert.deepEqual((await h.until(first.askId)).map((event) => event.kind), ['reading', 'text', 'stopped']);
  const second = await h.ask('ask', { question: 'go on', notes, isFollowUp: true });
  assert.match((await h.until(second.askId)).at(-1).text, /with what was before/);
  const third = await h.ask('ask', { question: 'dies', notes });
  assert.deepEqual((await h.until(third.askId)).at(-1), { askId: third.askId, kind: 'failed', error: 'Claude Code ended before the answer was there. It said: out of memory', isLimit: false, isLogin: false });
  const [a, b] = [h.ask('ask', { question: 'one', notes }), h.ask('ask', { question: 'two', notes })];
  assert.deepEqual([(await h.until((await a).askId)).at(-1).kind, (await h.until((await b).askId)).at(-1).kind], ['stopped', 'done']);
  assert.deepEqual(h.warned, []);
});

test('a folder that went since it was read last is the reason that nothing is found, also when its tool was allowed', async (t) => {
  const h = await setup(t);
  const why = async () => (await h.ask('find', { question: 'pump' })).why;
  fs.renameSync(h.at('app', 'notes'), h.at('app', 'away'));
  assert.equal(await why(), 'This folder does not answer now.');
  await h.ask('set', { usesTool: true });
  assert.equal(await why(), 'This folder does not answer now.');
});

test('notes that cannot be read any more are not asked about', async (t) => {
  const h = await setup(t);
  const note = h.at('app', 'notes', 'a.md');
  fs.rmSync(note);
  const { askId } = await h.ask('ask', { question: 'pump', notes: [note] });
  assert.equal((await h.until(askId)).at(-1).error, 'The notes could not be read.');
  assert.deepEqual(h.messages, []);
});

test('no note at all: said without asking Claude', async (t) => {
  const h = await setup(t);
  const { askId } = await h.ask('ask', { question: 'zebra', notes: [] });
  assert.deepEqual((await h.until(askId)).at(-1), { askId, kind: 'done', text: 'No note was found for this question.', sources: [], found: false });
  assert.equal(h.args, undefined);
});

test('a window that closes, and a quit, end the process', async (t) => {
  const h = await setup(t);
  await h.ask('ask', { question: 'hangs', notes: [h.at('app', 'notes', 'a.md')] });
  while (!h.told.length) await new Promise((resolve) => h.sender.once('told', resolve));
  while (!h.args) await new Promise(setImmediate);
  await new Promise((resolve) => setTimeout(resolve, 300));
  h.sender.isDestroyed = () => true;
  h.sender.emit('destroyed');
  assert.equal(h.ended.length, 1);
  h.asked.shutdown();
  assert.equal((await h.ask('state')).ok, false);
});

test('where a full session starts, and its first message', async (t) => {
  const h = await setup(t, { projects: ['', 'app', 'other/deep'] });
  const { folder, prompt } = await h.ask('full', { question: 'Which color?', answer: 'Blue.', sources: [{ path: h.at('app', 'notes', 'a.md'), n: 3 }, { path: '/etc/passwd', n: 1 }, null] });
  assert.equal(folder, h.at('app'), 'the project it lies in; never the home folder');
  assert.ok(prompt.includes(`- ${h.at('app', 'notes', 'a.md')}:3\n`) && prompt.includes(`README (${h.at('app', 'notes', 'README.md')})`) && !prompt.includes('passwd'));
  assert.ok(prompt.includes('> Which color?\n') && prompt.includes('> Blue.\n'));
  await h.ask('set', { folder: h.folders[1] });
  assert.equal((await h.ask('full', { question: 'x' })).folder, h.folders[1]);
});

test('a full session goes on in the folder its answer is from, also when another one was chosen since', async (t) => {
  const h = await setup(t);
  const note = h.at('app', 'notes', 'a.md');
  await h.until((await h.ask('ask', { question: 'pump', notes: [note] })).askId);
  await h.ask('set', { folder: h.folders[1] });
  const { folder, prompt } = await h.ask('full', { question: 'pump', answer: 'Blue.', sources: [{ path: note, n: 3 }] });
  assert.equal(folder, h.folders[0]);
  assert.ok(prompt.includes(`- ${note}:3`) && !prompt.includes(h.folders[1]));
  assert.equal((await h.ask('full', { question: 'x' })).folder, h.folders[1], 'without an answer it is the one that is chosen');
  await h.ask('end');
  assert.equal((await h.ask('full', { question: 'x', answer: 'y' })).folder, h.folders[1]);
});

test('what is no question, and what is no verb', async (t) => {
  const h = await setup(t);
  for (const data of [undefined, {}, { question: 5 }, { question: ' \u0000 ' }, { question: 'x'.repeat(4001) }]) for (const verb of ['find', 'ask', 'full']) assert.equal((await h.ask(verb, data)).ok, false);
  for (const verb of ['toString', '__proto__', undefined, 'run']) assert.equal((await h.ask(verb, {})).ok, false);
  assert.deepEqual(await h.ask('stop', {}), { ok: true });
  assert.deepEqual(await h.ask('end'), { ok: true });
});

test('main.js ends the process with the app, and hands over how claude is started', () => {
  const wiring = cut('main.js', '// --- A question to the knowledge base', 'const SETTING_DEFAULTS');
  assert.match(wiring, /before-quit'[^\n]*askNotes\.shutdown\(\)/);
  assert.match(wiring, /planClaude: planHelper/);
  const handed = ['findRows: searchByType', 'answers: (dir) => folderAccess.answers(dir)', 'projectFolders: () => [...getAllFolderMeta().values()]', 'env: cleanPtyEnv', 'claudeProgram: speechIpc.resolveClaudeBin'];
  for (const one of handed) assert.ok(wiring.includes(one), one);
});

test('preload.js: the page has one call and one listener', () => {
  const sent = [];
  let said = null;
  load(cut('preload.js', '  askNotes: ', '  // JSON text, see main.js').replace(/^/, 'const api = {') + '};\napi.askNotes(\'ask\', 5); api.onAskNotes((what) => sent.push(what));', {
    file: 'preload.js',
    globals: { sent, ipcRenderer: { invoke: (...args) => sent.push(args), on: (channel, fn) => { assert.equal(channel, 'ask-notes-said'); said = fn; } } },
  });
  said({}, 'event');
  assert.deepEqual(sent.map((one) => [].concat(one)), [['ask-notes', 'ask', 5], ['event']]);
});
