const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const PromptScreen = require('../public/prompt-screen');
const PromptText = require('../public/prompt-text');
const { typingGate } = require('../public/ctx-handoff');

// public/prompt-typing.js: that a saved prompt goes into the session the list
// was opened for, or nowhere. Real: the file, the screen marks and the gate.
// Fake: the terminals (rows of text), and the program behind them: `onInput`.

const FILE = path.join(__dirname, '..', 'public', 'prompt-typing.js');
const RULE = '─'.repeat(60);
const BOX = (...rows) => ({ rows: ['● done', '', RULE, '❯ ' + rows[0], ...rows.slice(1), RULE, '  status'], cursorY: 3 + rows.length - 1 });
const QUESTION = { rows: ['● Bash', RULE, ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Enter to confirm · Esc to cancel'], cursorY: 3 };
const WORKING = { rows: ['✻ Brewing… (4s · esc to interrupt)', '', RULE, '❯ ', RULE, '  status'], cursorY: 3 };

/**
 * The waits of the page, in the order of their times and without their length: the next one is over when
 * nothing else has come for some turns. However slow this computer is, what is there at once comes first.
 */
function waitsInOrder() {
  const waiting = new Map();
  let now = 0, last = 0, isGoing = false;
  const go = (turns) => setImmediate(() => {
    if (!waiting.size) { isGoing = false; return; }
    if (turns > 0) { go(turns - 1); return; }
    const [id, next] = [...waiting].reduce((first, one) => (one[1].at < first[1].at ? one : first));
    waiting.delete(id);
    now = next.at;
    next.fn();
    go(10);
  });
  return {
    setTimeout(fn, ms) { waiting.set(++last, { fn, at: now + ms }); if (!isGoing) { isGoing = true; go(10); } return last; },
    clearTimeout: (id) => { waiting.delete(id); },
  };
}

function setup({ screen = BOX(''), onInput } = {}) {
  const page = { sent: [], owned: new Set(), shown: 'one', covered: false, inputs: {}, waiting: new Set(), signals: new Map(), sleptMs: 0 };
  page.turn = { ok: true, why: '', give() {}, isOld: () => false };
  page.openSessions = new Map();
  page.add = (id, at = BOX('')) => {
    const entry = { closed: false, screen: at, session: { sessionId: id, projectPath: '/w' }, terminal: { write: (_text, done) => setImmediate(done) } };
    page.openSessions.set(id, entry);
    return entry;
  };
  const ctx = {
    console, Map, Set, Promise,
    Date: class extends Date { static now() { return page.clock ?? Date.now() + page.sleptMs; } },
    sessionSignals: page.signals,
    ...waitsInOrder(),
    openSessions: page.openSessions,
    sessionOnScreen: () => (page.covered ? null : page.shown),
    isOwnedElsewhere: (id) => page.owned.has(id),
    handoffInputs: (id) => ({ running: false, pendingRow: true, busy: false, screen: PromptScreen.promptScreen(page.openSessions.get(id).screen), request: { phase: 'idle', atMs: 0 }, ...page.inputs[id] }),
    handoffLookAgain: async (id) => page.lookAgain?.(id),
    handoffScreenRead: (id) => page.openSessions.get(id)?.screen || null,
    typingGate,
    catchUpTerminal: (id) => { page.flushed?.(id); return !page.waiting.has(id); },
    window: { PromptScreen, PromptText, TypingTurn: { take: async () => page.turn }, api: { sendInput: (id, data) => { page.sent.push([id, data]); onInput?.(page, id, data); } } },
  };
  vm.runInNewContext(fs.readFileSync(FILE, 'utf8'), ctx, { filename: FILE });
  page.typing = ctx.window.PromptTyping;
  page.one = page.add('one', screen);
  page.add('two');
  page.target = page.typing.targetOnScreen();
  return page;
}
const paste = (text) => `\x1b[200~${text}\x1b[201~`;
/** Opens the list, lets `meanwhile` happen, and chooses. */
async function choose(page, meanwhile = () => {}, text = 'fix it') {
  meanwhile(page);
  return page.typing.typeText(page.target, text);
}
const refused = async (why, options, meanwhile) => {
  const page = setup(options);
  const result = await choose(page, meanwhile);
  assert.equal(result.typed, false);
  assert.match(result.why, why);
  assert.deepEqual(page.sent, []);
};

test('the text goes to the prompt as one paste, and no Enter with it', async () => {
  const page = setup();
  assert.equal((await choose(page, undefined, 'fix\nthis')).typed, true);
  assert.deepEqual(page.sent, [['one', paste('fix\rthis')]]);
});

test('a session that has stopped to work since it was read last is typed into', async () => {
  const page = setup();
  page.inputs.one = { busy: true, busyKnown: true };
  page.lookAgain = (id) => { page.inputs[id].busy = false; };
  assert.equal((await choose(page)).typed, true);
});

test('a new session that is still "starting" is typed into once it shows its prompt', async () => {
  const page = setup();
  page.inputs.one = { pendingRow: true, running: false, busyKnown: false };
  assert.equal((await choose(page)).typed, true);
});

test('another session was put on screen while the list was open: nothing is typed, in either', () =>
  refused(/Another session is on screen/, {}, (page) => { page.shown = 'two'; }));

test('a view covers the session', () => refused(/Another session is on screen/, {}, (page) => { page.covered = true; }));

test('the session was moved to another window', async () => {
  await refused(/in another window/, {}, (page) => { page.openSessions.delete('one'); page.owned.add('one'); page.shown = null; });
  await refused(/in another window/, {}, (page) => { page.owned.add('one'); });
});

test('the session ended, or was closed, or was started again in a new terminal', async () => {
  await refused(/has ended/, {}, (page) => { page.one.closed = true; });
  await refused(/no longer open/, {}, (page) => { page.openSessions.delete('one'); page.shown = 'two'; });
  await refused(/no longer open/, {}, (page) => { page.openSessions.delete('one'); page.add('one'); });
});

test('/clear gave the same terminal a new id: it goes there, under the new id', async () => {
  const page = setup();
  const result = await choose(page, () => { page.openSessions.delete('one'); page.openSessions.set('new', page.one); page.shown = 'new'; });
  assert.equal(result.typed, true);
  assert.deepEqual(page.sent.map(([id]) => id), ['new']);
});

test('the session works, by its title or by its screen', async () => {
  await refused(/is working/, {}, (page) => { page.inputs.one = { busy: true }; });
  await refused(/does not show its prompt/, {}, (page) => { page.one.screen = WORKING; });
});

test('a question or a menu is never typed into', async () => {
  await refused(/asking you something/, {}, (page) => { page.one.screen = QUESTION; });
  await refused(/asking you something/, { screen: QUESTION });
  // A menu between two rules, with the pointer where a prompt has it.
  await refused(/asking you something/, { screen: BOX('1. Yes', '  2. No') });
  await refused(/does not show its prompt/, { screen: BOX('Yes', '❯ No') });
  await refused(/asking you something/, { screen: { rows: [...BOX('Yes', '  No').rows, ' Esc to cancel'], cursorY: 3 } });
  await refused(/does not show its prompt/, { screen: { rows: ['$ ', '', ''], cursorY: 0 } });
});

test('a question that is on its way to the screen is seen: waiting output is drawn first', async () => {
  const page = setup();
  let drawn = false;
  page.flushed = () => { page.waiting.delete('one'); if (!drawn) { drawn = true; page.waiting.add('one'); page.one.screen = QUESTION; } };
  const result = await choose(page);
  assert.equal(result.typed, false);
  assert.deepEqual(page.sent, []);
});

test('a screen that never comes to rest is not typed into', () =>
  refused(/does not come to rest/, {}, (page) => { page.waiting.add('one'); }));

test('the session changes while its screen is read: the last look decides', async () => {
  const page = setup();
  page.flushed = () => { setImmediate(() => { page.shown = 'two'; }); page.flushed = null; };
  assert.match((await choose(page)).why, /Another session/);
  assert.deepEqual(page.sent, []);
});

test('a plain terminal, and a session another line is being typed into', async () => {
  await refused(/plain terminal/, {}, (page) => { page.one.session.type = 'terminal'; });
  await refused(/another line/, {}, (page) => { page.inputs.one = { request: { phase: 'requested', atMs: Date.now() } }; });
});

test('a clipboard of a whole log is not poured into the terminal', async () => {
  const page = setup();
  assert.match((await choose(page, undefined, 'x'.repeat(100001))).why, /100000 characters/);
  assert.deepEqual(page.sent, []);
});

test('Esc while the values are fetched: nothing is typed and nothing is said', async () => {
  const page = setup();
  assert.deepEqual({ ...await page.typing.typeText(page.target, 'x', { wanted: () => false }) }, { typed: false, why: '' });
  assert.deepEqual(page.sent, []);
});

test('what goes in front of a text goes there only when something stands at the prompt', async () => {
  for (const [there, sent] of [['', 'fix it'], ['look at', '\r\rfix it']]) {
    const page = setup();
    page.openSessions.get('one').screen = BOX(there);
    await page.typing.typeText(page.target, 'fix it', { apart: '\n\n' });
    assert.deepEqual(page.sent.map(([, data]) => data), [`\x1b[200~${sent}\x1b[201~`]);
  }
});

// --- Send ---

/** A program that puts a paste into its box, after what is there. */
const echo = (show = (text) => text) => (page, id, data) => {
  const entry = page.openSessions.get(id);
  if (data === '\r') { entry.screen = BOX(''); return; }
  const had = entry.screen.rows[3].slice(2);
  entry.screen = BOX(...(had + show(data.slice(6, -6))).split('\r'));
};
async function typeAndSend(page, text = 'fix it', meanwhile = () => {}) {
  const typed = await page.typing.typeText(page.target, text);
  assert.equal(typed.typed, true, typed.why);
  meanwhile(page);
  return page.typing.send(page.target, text, typed);
}
const enters = (page) => page.sent.filter(([, data]) => data === '\r').map(([id]) => id);

test('send: Enter goes alone, once the box shows the text', async () => {
  for (const text of ['fix it', 'fix\nit\n\nnow', '1. fix it']) {
    const page = setup({ onInput: echo() });
    assert.equal(await typeAndSend(page, text), true, text);
    assert.deepEqual(enters(page), ['one']);
    assert.equal(page.sent.length, 2);
  }
  const page = setup({ onInput: echo(() => '[Pasted text #1 +40 lines]') });
  assert.equal(await typeAndSend(page, 'x\n'.repeat(40)), true, 'a long paste shows as a mark');
});

test('send: a half-typed line stays and is not sent along', async () => {
  for (const show of [undefined, () => '[Pasted text #2 +3 lines]']) {
    const page = setup({ screen: BOX('my own words '), onInput: echo(show) });
    assert.equal(await typeAndSend(page), false);
    assert.deepEqual(enters(page), []);
    assert.match(page.one.screen.rows[3], /my own words/);
  }
});

test('send: not before the program has shown the paste, also when the box held the same text', async () => {
  const page = setup({ screen: BOX('fix it') });
  assert.equal(await typeAndSend(page), false);
  assert.deepEqual(enters(page), []);
});

test('send: a question that came after the paste gets no Enter', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => { page.one.screen = QUESTION; }), false);
  assert.deepEqual(enters(page), []);
});

test('send: words typed after the paste are not sent', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => { page.one.screen = BOX('fix it and th'); }), false);
});

test('send: the user went on to another session: the Enter goes to the first one or nowhere', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => { page.shown = 'two'; }), true);
  assert.deepEqual(enters(page), ['one']);
  const moved = setup({ onInput: echo() });
  assert.equal(await typeAndSend(moved, 'fix it', () => { moved.openSessions.delete('one'); moved.owned.add('one'); }), false);
  assert.deepEqual(enters(moved), []);
});

test('the box is read over several rows, and only where the cursor is in it', () => {
  const { promptBox } = PromptScreen;
  assert.equal(promptBox(BOX('')), '');
  assert.equal(promptBox({ ...BOX('Try "edit <filepath> to…"'), cursorX: 2 }), '', 'the example of an empty box');
  assert.equal(promptBox(BOX('one', '  two', '', '  three')), 'onetwothree');
  assert.equal(promptBox({ ...BOX('one', '  two'), cursorY: 6 }), null);
  assert.equal(promptBox({ rows: [...BOX('one', '  two').rows, RULE, '❯ x', RULE], cursorY: 3 }), null, 'two boxes');
  assert.equal(promptBox({ rows: ['✻ Brewing… (4s)', RULE, '❯ a', '  b', RULE], cursorY: 2 }), null, 'a turn runs');
  assert.equal(promptBox({ rows: ['✻ Brewing… (4s)', '', RULE, '❯ a', '  b', RULE], cursorY: 3 }), null, 'a turn runs');
  assert.equal(promptBox(null), null);
  assert.equal(promptBox({ rows: [1, 2, 3], cursorY: 1 }), null);
});

// --- A command for the shell ---

const SHELL_BOX = (text) => ({ rows: ['\u25cf done', '', RULE, '! ' + text, RULE, '  status'], cursorY: 3 });

test('a command: "!" as a key, then the paste, and no Enter with it', async () => {
  const page = setup();
  assert.equal((await page.typing.typeCommand(page.target, 'npm test')).typed, true);
  assert.deepEqual(page.sent, [['one', '!' + paste('npm test')]]);
});

test('a command goes only to an empty prompt, and never into a question or a session that works', async () => {
  for (const [screen, why] of [[BOX('my own words'), /text at the prompt already/], [SHELL_BOX('ls'), /text at the prompt already/], [SHELL_BOX(''), /text at the prompt already/], [QUESTION, /asking you something/], [WORKING, /does not show its prompt/]]) {
    const page = setup({ screen });
    const result = await page.typing.typeCommand(page.target, 'npm test');
    assert.equal(result.typed, false);
    assert.match(result.why, why);
    assert.deepEqual(page.sent, []);
  }
});

test('a command of Claude Code itself goes there without the "!", by the same rules', async () => {
  const page = setup();
  assert.equal((await page.typing.typeSlashCommand(page.target, '/remote-control')).typed, true);
  assert.deepEqual(page.sent, [['one', paste('/remote-control')]]);
  for (const screen of [BOX('my own words'), SHELL_BOX(''), QUESTION, WORKING]) {
    const other = setup({ screen });
    assert.equal((await other.typing.typeSlashCommand(other.target, '/remote-control')).typed, false);
    assert.deepEqual(other.sent, []);
  }
});

test('a command with more than one plain line in it is not typed, whoever asks', async () => {
  for (const command of ['a\nb', 'a\rb', 'a\x1b[201~\rb', '', ' ']) {
    const page = setup();
    assert.equal((await page.typing.typeCommand(page.target, command)).typed, false, JSON.stringify(command));
    assert.deepEqual(page.sent, []);
  }
});

test('a command is sent once the shell box shows it whole, and only then', async () => {
  const run = async (after) => {
    const page = setup({ onInput: (p, id, data) => { if (data !== '\r') p.openSessions.get(id).screen = after; } });
    await page.typing.typeCommand(page.target, 'npm test');
    return [await page.typing.sendCommand(page.target, 'npm test'), enters(page).length];
  };
  assert.deepEqual(await run(SHELL_BOX('npm test')), [true, 1]);
  for (const screen of [SHELL_BOX('npm test x'), SHELL_BOX('[Pasted text #1]'), BOX('! npm test'), BOX(''), QUESTION]) assert.deepEqual(await run(screen), [false, 0], screen.rows[3]);
});

test('a command goes to an empty prompt of the session on screen, without Enter', async () => {
  const pick = (page, how) => page.typing.typeSlashCommand(page.target, '/deploy', { onScreen: true, ...how });
  const page = setup();
  assert.equal((await pick(page)).typed, true);
  assert.deepEqual(page.sent, [['one', paste('/deploy')]]);

  for (const [why, meanwhile, how] of [
    [/Another session is on screen/, (p) => { p.shown = 'two'; }],
    [/There is text at the prompt already/, (p) => { p.one.screen = BOX('half a line'); }],
    [/asking you something/, (p) => { p.one.screen = QUESTION; }],
    [/is working/, (p) => { p.inputs.one = { busy: true }; }],
    [/^$/, () => {}, { wanted: () => false }],
  ]) {
    const one = setup();
    meanwhile(one);
    const reply = await pick(one, how);
    assert.equal(reply.typed, false);
    assert.match(reply.why, why);
    assert.deepEqual(one.sent, []);
  }
});

test('a session just started gets the text once it shows its prompt, after a question it asks first', async () => {
  const page = setup({ screen: { rows: ['starting'], cursorY: 0 } });
  const heard = new Set();
  page.one.terminal.onWriteParsed = (fn) => { heard.add(fn); return { dispose: () => heard.delete(fn) }; };
  const draw = async (screen) => { page.one.screen = screen; for (const fn of [...heard]) fn(); await new Promise((resolve) => setTimeout(resolve, 20)); };
  page.shown = 'two'; // the user has gone on
  const typed = page.typing.typeWhenReady(page.target, 'fix it');
  await draw(QUESTION);
  await draw(WORKING);
  assert.deepEqual(page.sent, []);
  await draw(BOX(''));
  assert.equal((await typed).typed, true);
  assert.deepEqual(page.sent, [['one', paste('fix it')]]);
  assert.equal(heard.size, 0);
});

test('a session that ends before it shows its prompt gets nothing, and that is said', async () => {
  const page = setup({ screen: QUESTION });
  page.one.terminal.onWriteParsed = () => ({ dispose() {} });
  const typed = page.typing.typeWhenReady(page.target, 'fix it');
  page.one.closed = true;
  assert.deepEqual({ ...await typed }, { typed: false, why: 'The session has ended.' });
  assert.deepEqual(page.sent, []);
});

test('a session just started gets no text into what the user types there meanwhile: their Enter would send both', async () => {
  const page = setup({ screen: { rows: ['starting'], cursorY: 0 } });
  const heard = new Set();
  page.one.terminal.onWriteParsed = (fn) => { heard.add(fn); return { dispose: () => heard.delete(fn) }; };
  const draw = async (screen) => { page.one.screen = screen; for (const fn of [...heard]) fn(); await new Promise((resolve) => setTimeout(resolve, 20)); };
  const typed = page.typing.typeWhenReady(page.target, 'fix it');
  await draw(BOX('yes'));
  assert.deepEqual(page.sent, []);
  await draw(BOX(''));
  assert.equal((await typed).typed, true);
  assert.deepEqual(page.sent, [['one', paste('fix it')]]);
});

test('typing that begins between the two looks at the screen keeps the text out too', async () => {
  const page = setup();
  page.one.terminal.onWriteParsed = () => ({ dispose() {} });
  let looks = 0;
  page.flushed = () => { looks += 1; if (looks === 2) page.one.screen = BOX('yes'); if (looks === 3) page.one.closed = true; };
  assert.equal((await page.typing.typeWhenReady(page.target, 'fix it')).typed, false);
  assert.deepEqual(page.sent, []);
});

// --- The keys of the user, and what comes between the paste and the Enter ---

test('a key pressed after the paste, that the screen does not show yet: no Enter, for it would send that too', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => page.typing.noteKey(page.one, 'x')), false);
  assert.deepEqual(enters(page), []);
  const command = setup({ onInput: (at, _id, data) => { if (data !== '\r') at.one.screen = { ...BOX(''), rows: BOX('').rows.with(3, '! npm test') }; } });
  assert.equal((await command.typing.typeCommand(command.target, 'npm test')).typed, true);
  command.typing.noteKey(command.one, 'x');
  assert.equal(await command.typing.sendCommand(command.target, 'npm test'), false);
  assert.deepEqual(enters(command), []);
});

test('what the terminal sends by itself is no key of the user', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => { for (const data of ['\x1b[<0;3;4M', '\x1b[I', '\x1b[?1;2c', '\x1b[4;5R']) page.typing.noteKey(page.one, data); }), true);
  assert.deepEqual(enters(page), ['one']);
});

test('a key that is not on the screen yet: what needs an empty prompt waits for it', async () => {
  for (const type of [(page) => page.typing.typeText(page.target, 'fix it', { atEmpty: true }), (page) => page.typing.typeSlashCommand(page.target, '/compact')]) {
    const page = setup();
    page.clock = 1000; // it stands: that key was just now, however slow this computer is
    page.typing.noteKey(page.one, 'x');
    const { typed, why } = await type(page);
    assert.equal(typed, false);
    assert.match(why, /You are typing/);
    assert.deepEqual(page.sent, []);
    page.clock = 1500;
    assert.equal((await type(page)).typed, true, 'the key is drawn by now, and it left nothing');
  }
});

test('a question is announced before it is drawn: no Enter into it. One that was known before the paste is an old word', async () => {
  const page = setup({ onInput: echo() });
  assert.equal(await typeAndSend(page, 'fix it', () => page.signals.set('one', { needsYou: true })), false);
  assert.deepEqual(enters(page), []);
  const old = setup({ onInput: echo() });
  old.signals.set('one', { needsYou: true });
  assert.equal(await typeAndSend(old), true);
});

test('the window stood still, or the computer slept: its turn is over, nothing is typed and no Enter pressed', async () => {
  const page = setup({ onInput: echo() });
  page.turn.isOld = () => true;
  assert.match((await page.typing.typeText(page.target, 'fix it')).why, /stood still/);
  assert.match((await page.typing.typeCommand(page.target, 'npm test')).why, /stood still/);
  assert.deepEqual(page.sent, []);
  const slept = setup({ onInput: echo() });
  assert.equal(await typeAndSend(slept, 'fix it', () => { slept.sleptMs = 3600000; }), false);
  assert.deepEqual(enters(slept), []);
});
