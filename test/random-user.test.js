'use strict';
// The pure parts of the random user (scripts/random-user): which steps a seed
// gives, how a failure is made shorter, and what the rules call wrong. The run
// itself needs a screen: `npm run random-user`.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeSteps, shortest, parseKey, KEYS, KINDS } = require('../scripts/random-user/steps');
const { createLasting, judge, judgeTyped, typedIn } = require('../scripts/random-user/rules');
const { takeMessages, judgePrograms, judgeStarts, judgeNexts, createWatch } = require('../scripts/random-user/watch');

test('a seed always gives the same steps, another one others, and more steps begin the same', () => {
  assert.deepEqual(makeSteps(7, 50), makeSteps(7, 50));
  assert.notDeepEqual(makeSteps(7, 50), makeSteps(8, 50));
  assert.deepEqual(makeSteps(7, 80).slice(0, 50), makeSteps(7, 50));
  assert.deepEqual(new Set(makeSteps(1, 5000).map((step) => step.kind)), new Set(KINDS.map(([, kind]) => kind)));
});

test('the keys come from the list of keys, without those of the menu and the letters', () => {
  for (const key of ['Ctrl+Shift+P', 'Ctrl+Shift+[', 'Alt+Left', 'Esc', 'Shift+Tab']) assert.ok(KEYS.includes(key), key);
  for (const key of ['Ctrl+Q', 'Ctrl+R', 'F11', 'N', '/']) assert.ok(!KEYS.includes(key), key);
  assert.deepEqual(parseKey('Ctrl+Shift+P'), { key: 'P', code: 'KeyP', keyCode: 80, modifiers: 10 });
  assert.equal(parseKey('Ctrl+mouse wheel'), null);
});

test('the shortest list keeps the steps that a failure needs, and only those', async () => {
  let tries = 0;
  const fails = async (lists) => { tries += lists.length; return lists.find((list) => list.includes(17) && list.includes(83)) || null; };
  assert.deepEqual(await shortest(Array.from({ length: 100 }, (_, i) => i), fails), [17, 83]);
  assert.ok(tries < 120, `${tries} tries`);
  assert.deepEqual(await shortest([1], async () => null), [1]);
});

const terminal = (id, more) => ({ id, closed: false, opening: false, failed: false, shown: false, keyboard: false, ...more });
const good = (more = {}) => ({
  window: 1, tab: 'sessions', grid: false, active: 'a', task: false, focus: { name: 'textarea', seen: true, inert: false, inTop: false }, layers: [], modal: false, question: false,
  views: [], area: true, placeholder: false, placeholderOnTop: false, gridShown: false, header: { id: 'a', name: 'A' }, title: 'A', wantedTitle: 'A', name: 'A', row: 'A', rowActive: true,
  activeRows: ['a'], paneRows: [], cards: [], focusedCards: [], owners: {}, running: ['a'], open: [terminal('a', { shown: true, keyboard: true })], overflow: 0, count: 0, states: {}, ...more,
});
const rules = (...looks) => judge(looks).map(({ rule }) => rule);

test('nothing is wrong with a session on screen, a dialog over it, or a page in front', () => {
  assert.deepEqual(rules(good()), []);
  const under = [terminal('a', { shown: true })];
  assert.deepEqual(rules(good({ open: under, layers: ['div.box'], modal: true, focus: { name: 'button', seen: true, inTop: true } })), []);
  assert.deepEqual(rules(good({ open: under, layers: ['div.box'], modal: true, focus: null })), []);
  assert.deepEqual(rules(good({ open: [terminal('a')], views: ['stats-viewer'], area: false, header: null, focus: null })), []);
});

test('each rule finds what it is for', () => {
  const shown = (id) => terminal(id, { shown: true });
  for (const [rule, more] of [
    ['keyboard nowhere', { focus: null, open: [shown('a')] }],
    ['keyboard in something hidden', { focus: { name: 'input', seen: false } }],
    ['keyboard behind a dialog', { layers: ['div.box'], modal: true }],
    ['keyboard in another session', { open: [shown('a'), terminal('b', { keyboard: true })] }],
    ['two views', { area: false, views: ['stats-viewer', 'plan-viewer'], open: [terminal('a')] }],
    ['view and terminals', { views: ['stats-viewer'] }],
    ['nothing on screen', { area: false, header: null, open: [terminal('a')] }],
    ['placeholder', { placeholderOnTop: true }],
    ['two sessions', { open: [shown('a'), shown('b')] }],
    ['session without a card', { grid: true, gridShown: true, cards: ['a'], open: [shown('a'), shown('b')] }],
    ['header of another session', { header: { id: 'b', name: 'B' } }],
    ['names differ', { header: { id: 'a', name: 'Old' } }],
    ['row not marked', { rowActive: false, activeRows: [] }],
    ['states differ', { count: 1 }],
    ['states differ', { states: { b: { state: 'running', row: 'ready', asks: false, switcher: 'working', live: true } } }],
    ['states differ', { states: { b: { state: 'running', row: null, asks: false, switcher: 'ready', live: true } } }],
    ['another row marked', { active: null, activeRows: ['a'], open: [], header: null, row: null, placeholder: true }],
  ]) assert.deepEqual(rules(good(more)), [rule]);
  assert.deepEqual(rules(good(), good({ window: 2 })), ['session in two windows']);
  const says = (state) => ({ states: { b: { state, row: state, asks: false, switcher: { ready: 'ready', aside: 'aside' }[state] || '', live: true } } });
  const other = { window: 2, active: null, activeRows: [], open: [], header: null, placeholder: true, row: null };
  assert.deepEqual(rules(good(says('aside')), good({ ...other, ...says('idle') })), ['windows disagree']);
  assert.deepEqual(rules(good(says('ready')), good({ ...other, ...says('idle') })), [], 'read there, and not here');
  assert.deepEqual(rules(good({ owners: { a: 2 } }), good({ window: 2, active: null, activeRows: [], open: [], header: null, placeholder: true, row: null })), ['windows disagree']);
});

test('what is typed has to reach its session whole, and no other', () => {
  const found = (...args) => judgeTyped(...args).map(({ rule }) => rule);
  assert.deepEqual(found({ a: 'word\r' }, { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'wor\r' }, { a: 'word\r' }), ['typed text is wrong']);
  assert.deepEqual(found({}, { a: 'word\r' }), ['typed text is lost']);
  assert.deepEqual(found({ a: 'word\r', b: 'x' }, { a: 'word\r' }), ['typed into another session']);
  assert.deepEqual(found({ b: '\x1b' }), ['typed into another session'], 'an Escape that closed something is not for the session');
  assert.deepEqual(found({ b: '\x1b' }, {}, ['b']), []);
  assert.deepEqual(found({ a: 'one\r\x1b[Atwo\r' }, { a: 'one\rtwo\r' }, ['a']), [], 'a key between two lines');
  assert.deepEqual(found({ a: 'one\rt\x1b[Awo\r' }, { a: 'one\rtwo\r' }, ['a']), ['typed text is wrong']);
  // Typed while it started: the end of it, or all of it with the next word.
  assert.deepEqual(found({ a: 'rd\n' }, {}, [], { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'word\rmore\r' }, { a: 'more\r' }, [], { a: 'word\r' }), []);
  assert.deepEqual(found({ a: 'wo' }, {}, [], { a: 'word\r' }), ['typed text is wrong']);
  assert.deepEqual(found({ a: 'permit\r2' }, { a: 'permit\r' }, [], { a: '2' }), [], 'and the answer behind it');
});

test('what a terminal answers by itself was not typed', () => {
  assert.equal(typedIn('\x1b[I\x1b[?1;2ca\x1b[24;80R\x1b]11;rgb:1a1a/1a1a/1a1a\x1b\\b\x1b[<0;10;5M\x1b[O'), 'ab');
  assert.equal(typedIn('\x1b[A\x1b'), '\x1b[A\x1b', 'keys were');
});

test('what all windows share has to be the same in both, as far as both show it', () => {
  const shared = (more) => ({ colors: 'dark', keys: { grid: 'Ctrl+G' }, groups: [], begins: [], sessions: { b: { name: 'B', labels: '' } }, rows: {}, ...more });
  const other = { window: 2, active: null, activeRows: [], open: [], header: null, placeholder: true, row: null };
  const found = (one, two, more) => rules(good(shared(one)), good({ ...other, ...shared(two), ...more }));
  assert.deepEqual(found({}, {}), []);
  for (const differs of [{ colors: 'light' }, { keys: { grid: '' } }, { groups: ['Harbor: a'] }, { sessions: { b: { name: 'B', labels: 'paint' } } }, { sessions: {} }]) assert.deepEqual(found({}, differs), ['lists differ']);
  assert.deepEqual(found({}, { sessions: {} }, { tab: 'plans' }), [], 'its lists are read again when they come on screen');
  assert.deepEqual(found({ begins: ['b'] }, { sessions: {} }), [], 'nothing said yet: only its own window knows it');
  const named = (name, beside) => ({ rows: { b: { name, group: '', older: false, beside } } });
  assert.deepEqual(found(named('B', ''), named('B 2', '')), ['lists differ']);
  assert.deepEqual(found(named('B', ''), named('B 2', 'a')), [], 'not read in one of them: there the part before has its own row');
  const row = (group, older) => ({ rows: { b: { name: 'B', group, older } } });
  assert.deepEqual(found(row('Harbor', false), row('', false)), ['lists differ']);
  assert.deepEqual(found(row('Harbor', false), row('', true)), [], 'the Older fold has no groups');
});

test('a message comes once, whole, and only to those it was sent to', () => {
  const messages = new Map([['go on', { to: ['a'], got: new Map() }]]);
  const due = new Set();
  const paste = '\x1b[200~go on\x1b[201~';
  const take = (id, data) => { const { rest, found } = takeMessages(id, data, messages, due); return [rest, ...found.map(({ rule }) => rule)]; };
  assert.deepEqual(take('a', paste), ['']);
  assert.deepEqual(take('a', '\r'), [''], 'its Enter comes later');
  assert.deepEqual(take('a', '\r'), ['\r'], 'and only once');
  assert.deepEqual(take('a', `word\r${paste}\r`), ['word\r', 'message comes twice']);
  assert.deepEqual(take('b', paste), ['', 'message to another session']);
  assert.deepEqual(take('a', '\x1b[200~other\x1b[201~'), ['\x1b[200~other\x1b[201~'], 'some other paste');
});

test('a model that is chosen twice may be typed twice, and what waits at a prompt is no key of the user', () => {
  const messages = new Map([['/model opus', { to: ['a', 'a'], got: new Map(), most: new Map([['a', 2]]) }]]);
  const due = new Set();
  const paste = (text) => `\x1b[200~${text}\x1b[201~`;
  const take = (id, data) => { const { rest, found } = takeMessages(id, data, messages, due, ['The check "']); return [rest, ...found.map(({ rule }) => rule)]; };
  assert.deepEqual(take('a', `${paste('/model opus')}\r`), ['']);
  assert.deepEqual(take('a', `${paste('/model opus')}\r`), ['']);
  assert.deepEqual(take('a', `${paste('/model opus')}\r`), ['', 'message comes twice']);
  assert.deepEqual(take('b', `${paste('/model opus')}\r`), ['', 'message to another session']);
  assert.deepEqual(take('b', paste('The check "lint" failed')), ['']);
});

test('a next message is in its list until its session has got it', () => {
  const messages = new Map([['one', { to: ['a'], got: new Map(), most: new Map() }]]);
  const next = { text: 'one', id: 'a', added: true };
  const found = (texts, more, why = '') => judgeNexts([{ ...next, ...more }], { a: { texts, why } }, messages).map(({ rule }) => rule);
  assert.deepEqual([found(['one']), found([]), found([], { deleted: true }), found([], { added: false })], [[], ['next message is lost'], [], []]);
  assert.deepEqual(judgeNexts([next], null, messages), []);
  messages.get('one').got.set('a', 1);
  assert.deepEqual(found([]), [], 'it came');
  found(['one']);
  assert.equal(messages.get('one').most.size, 0, 'sent, and it still waits: a second one is a fault');
  const { WHY } = require('../next-messages');
  for (const why of ['held', 'entered', 'lost', 'reloaded', 'refused']) {
    messages.get('one').most.clear();
    found(['one'], {}, WHY[why]);
    assert.equal(messages.get('one').most.get('a'), 2, why);
  }
  messages.get('one').most.clear();
  found(['one'], {}, 'The message stands at the prompt, but Enter was not pressed: the box does not show just this text.');
  assert.equal(messages.get('one').most.get('a'), 2, 'typed without Enter: the user can send it again');
});

test('a program that runs is known to every window, and a first message starts one', () => {
  const look = (running, sessions, begins = []) => ({ window: 1, running, sessions, begins });
  const found = (...looks) => judgePrograms([{ pid: 7, sessionId: 'a' }], looks).length;
  assert.equal(found(look(['a'], { a: {} }), look(['a'], {})), 0);
  assert.equal(found(look(['a'], {}, ['a'])), 0);
  assert.equal(found(look(['a'], { a: {} }), look([], { a: {} })), 1);
  assert.equal(found(look(['a'], {})), 1);
  const starts = (prompts, now) => judgeStarts([{ text: 'mend', at: 0 }], prompts, now).map(({ rule }) => rule);
  assert.deepEqual([starts([], 1000), starts(['mend'], 60000), starts([], 60000), starts(['mend', 'mend'], 1)], [[], [], ['first message is lost'], ['started twice']]);
});

test('several programs can be started with one text, and a kind of step can come more often', () => {
  const of = (n, now) => judgeStarts([{ text: 'mend', at: 0, count: 2 }], Array(n).fill('mend'), now).map(({ rule }) => rule);
  assert.deepEqual([of(2, 60000), of(1, 1000), of(1, 60000), of(3, 1)], [[], [], ['first message is lost'], ['started twice']]);
  const merges = (often) => makeSteps(1, 400, often).filter(({ kind }) => kind === 'merge').length;
  assert.ok(merges(['merge']) > 3 * merges([]));
});

test('what is wrong for a moment, again and again, is not what stays wrong', () => {
  const lasting = createLasting();
  const row = { rule: 'states differ', text: 'a' }, other = { rule: 'states differ', text: 'b' };
  const at = (now, ...found) => lasting(found, now).map(({ text, forMs }) => `${text} ${forMs}`);
  assert.deepEqual(at(0, row), ['a 0']);
  assert.deepEqual(at(1000, row, other), ['a 1000', 'b 0']);
  assert.deepEqual(at(2000, other), ['b 1000']);
  assert.deepEqual(at(3500, row, other), ['a 0', 'b 2500'], 'it was right in between');
});

test('two dialogs are not open together, but a question can stand over one', () => {
  assert.deepEqual(rules(good({ dialogs: ['.gl-dialog', '.app-dialog'] })), []);
  assert.deepEqual(rules(good({ dialogs: ['.gl-dialog', '.start-sets'] })), ['two dialogs']);
  assert.deepEqual(rules(good({ dialogs: ['.app-dialog', '.app-dialog'] })), ['two dialogs']);
});

test('a file is somewhere in the projects or in the bin, also under another name', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'random-watch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const run = { root, home: path.join(root, 'home'), harbor: path.join(root, 'work', 'harbor'), project: path.join(root, 'home', 'project'), trash: path.join(root, 'trash'), runDir: path.join(root, 'programs') };
  const transcripts = path.join(run.home, '.claude', 'projects', 'x');
  for (const dir of [run.harbor, run.project, run.trash, run.runDir, transcripts]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(run.project, 'a.md'), 'one');
  fs.writeFileSync(path.join(run.project, 'empty.md'), '');
  fs.writeFileSync(path.join(transcripts, 's1.jsonl'), 'x');
  const watch = createWatch({ run, folders: [run.project, run.harbor], sessions: [{ id: 's1' }], isStopped: () => false });
  const found = () => watch.look([]).map(({ rule }) => rule);
  assert.deepEqual(found(), []);
  fs.renameSync(path.join(run.project, 'a.md'), path.join(run.harbor, 'b.md'));
  fs.renameSync(path.join(run.project, 'empty.md'), path.join(run.trash, '0-empty.md'));
  fs.renameSync(path.join(transcripts, 's1.jsonl'), path.join(run.trash, '1-s1.jsonl'));
  assert.deepEqual(found(), []);
  const half = path.join(run.project, '.a.md.4711-3.tmp');
  fs.writeFileSync(half, 'on');
  assert.deepEqual(found(), ['half a file is left']);
  fs.unlinkSync(half);
  assert.deepEqual(found(), [], 'it was there for a moment');
  const paste = '\x1b[200~again\x1b[201~\r';
  watch.promised.next('again', 's1');
  watch.promised.next('again', 's1');
  watch.take('s1', paste + paste);
  assert.deepEqual(found(), [], 'put on the list twice');
  watch.promised.command('for another', 's2');
  watch.promised.pastes('s1');
  watch.take('s1', '\x1b[200~for another\x1b[201~');
  assert.deepEqual(found(), [], 'the user pasted it there');
  watch.promised.next('cut off', 's1');
  watch.take('s1', '\x1b[200~cut off\x1b[201~');
  watch.startsAnew('s1');
  watch.take('s1', '\x1b[200~cut off\x1b[201~\r');
  assert.deepEqual(found(), [], 'its program ended before the Enter: it was never sent');
  watch.promised.added('again');
  watch.promised.deleted('again');
  assert.deepEqual(watch.asked(), ['s1'], 'Undo can bring it back');
  fs.unlinkSync(path.join(run.harbor, 'b.md'));
  fs.unlinkSync(path.join(run.trash, '0-empty.md'));
  fs.unlinkSync(path.join(run.trash, '1-s1.jsonl'));
  assert.deepEqual(found(), ['file is lost', 'file is lost', 'session is lost']);
});
