'use strict';

// The screens are invented, in the form Claude Code draws its boxes.

const test = require('node:test');
const assert = require('node:assert/strict');
const { readQuestion, unknownPart, MAX_LINES } = require('../public/question-screen');

const COLS = 80;
const EDGE = '─'.repeat(COLS);
const HINT = ' Esc to cancel · Tab to amend';
const TALK = ['❯ run the tests', '', '● I will run them.', ''];

/** The rows on a screen of 40 rows, the cursor behind the last one unless it is told. */
const screen = (rows, { cursorY = rows.length - 1, height = 40 } = {}) => ({ rows: [...rows, ...Array(Math.max(0, height - rows.length)).fill('')], cursorY, cols: COLS });
const bash = ({ command = ['npm test'], choices = [' ❯ 1. Yes', "   2. Yes, and don't ask again for npm test commands in /work/harbor", '   3. No'], hint = ['', HINT] } = {}) => [
  ...TALK, EDGE, ' Bash command', '', ...command.map((row) => `   ${row}`), '   Runs the tests', '',
  ' Do you want to proceed?', ...choices, ...hint,
];
const labels = (read) => readQuestion(read).choices?.map(({ n, label }) => `${n} ${label}`) ?? null;
const unsure = (read, why) => {
  const found = readQuestion(read);
  assert.equal(found.choices, null, why);
  assert.equal(found.key, null, why);
  return found;
};

test('a permission question is read with its text and its choices', () => {
  const found = readQuestion(screen(bash()));
  assert.equal(found.text, 'Bash command\n\n  npm test\n  Runs the tests\n\nDo you want to proceed?');
  assert.deepEqual(found.choices, [{ n: 1, label: 'Yes' }, { n: 2, label: "Yes, and don't ask again for npm test commands in /work/harbor" }, { n: 3, label: 'No' }]);
  assert.equal(found.rest, false);
  assert.equal(found.more, 0);
  // At the very bottom of the screen, and with the space the program may use.
  assert.deepEqual(labels(screen(bash(), { height: 0 })), labels(screen(bash())));
  assert.deepEqual(labels(screen(bash({ choices: [' ❯\u00a01. Yes', '   2. No'] }))), ['1 Yes', '2 No']);
});

test('wrapped lines: of the command, of a choice, and of the hints', () => {
  const command = ['curl --header "accept: text/plain" https://harbor.example/one/very/long/', 'address/that/goes/on > tide.txt'];
  const choices = [' ❯ 1. Yes', "   2. Yes, and don't ask again for curl commands in", '      /work/harbor/a/very/long/folder', '   3. No'];
  const found = readQuestion(screen(bash({ command, choices, hint: ['', ' Esc to cancel · Tab to amend ·', ' ctrl+e to explain'] })));
  assert.match(found.text, /long\/\n {2}address/);
  assert.equal(found.choices[1].label, "Yes, and don't ask again for curl commands in\n/work/harbor/a/very/long/folder");
});

test('the pointer is the one of prompt-screen.js', () => {
  const { PROMPT_MARKS } = require('../public/prompt-screen');
  assert.ok(labels(screen(bash({ choices: [` ${PROMPT_MARKS.POINTER} 1. Yes`, '   2. No'] }))));
});

test('the choices can be in any language', () => {
  for (const [yes, no] of [['Ja, ausführen', 'Nein'], ['はい、実行します', 'いいえ'], ['Да', 'Нет'], ['نعم', 'لا'], ['Oui 👍', 'Non']]) {
    assert.deepEqual(labels(screen(bash({ choices: [` ❯ 1. ${yes}`, `   2. ${no}`] }))), [`1 ${yes}`, `2 ${no}`]);
  }
});

const ASK = (choices, more = {}) => screen([...TALK, EDGE, ' ☐ Color', '', 'Which color does the gate get?', '', ...choices, '', 'Enter to select · ↑/↓ to navigate · Esc to cancel'], more);

test('a question with free text: the choices that want text are no buttons', () => {
  const found = readQuestion(ASK(['❯ 1. Red', '     Like the old one', '  2. Blue', '     Like the sea', '  3. Type something.', EDGE, '  4. Chat about this']));
  assert.deepEqual(found.choices, [{ n: 1, label: 'Red\nLike the old one' }, { n: 2, label: 'Blue\nLike the sea' }]);
  assert.equal(found.rest, true);
  assert.equal(readQuestion(screen(bash({ choices: [' ❯ 1. Yes', '   2. No, and tell Claude what to do differently (esc)'] }))).rest, true);
  unsure(ASK(['❯ 1. Type something.', '  2. Chat about this']), 'nothing but text');
  unsure(screen(bash({ choices: [' ❯ 1. Yes, and tell Claude what to do next', '   2. No'] })), 'the first choice takes text now');
});

test('text is being typed into a choice, or the pointer was moved: only Open', () => {
  const rows = bash();
  const first = rows.findIndex((row) => row.includes('❯ 1.'));
  for (const cursorY of [first, first + 1, first + 2, null, undefined]) unsure({ ...screen(rows), cursorY }, `the cursor in row ${cursorY}`);
  unsure(screen(bash({ choices: ['   1. Yes', ' ❯ 2. No'] })));
  unsure(ASK(['  1. Red', '  2. Blue', '❯ 3. green like', EDGE, '  4. Chat about this']));
  unsure(ASK(['❯ 1. Red', '  2. Blue', EDGE, '  3. Purple']), 'something else after the line');
  unsure(ASK(['❯ 1. Red', '  2. Blue', EDGE, '     of the sea', '  3. Chat about this']));
});

test('several can be ticked, or a preview stands beside them: only Open', () => {
  unsure(ASK(['❯ 1. [ ] Red', '  2. [✔] Blue']));
  unsure(ASK(['❯ 1. ☐ Red', '  2. ☑ Blue']));
  unsure(ASK(['❯ 1. Red   ┌──────────┐', '  2. Blue  │ a gate   │', '           └──────────┘']));
});

test('a finished box above the open one is not read', () => {
  const old = bash({ command: ['rm -rf /tmp/old'] });
  const found = readQuestion(screen([...old, '', '● Done.', '', ...bash().slice(4)], { height: 60 }));
  assert.doesNotMatch(found.text, /rm -rf/);
  assert.equal(found.choices.length, 3);
  // Only the finished one is there: the session went on.
  unsure(screen([...bash(), '', '● Done.']));
  unsure(screen([...bash(), '', EDGE, '❯ ', EDGE, '  status']), 'the input box is under it');
  unsure(screen([...bash(), '', '✻ Brewing… (4s · esc to interrupt)']));
});

test('two boxes that cannot be told apart: only Open', () => {
  // The line between them is gone.
  unsure(screen([...bash(), ' Bash command', '   rm x', ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', HINT]));
  unsure(screen(bash({ command: ['echo "', '❯ 1. Yes', '  2. No', '"'] })), 'a command that looks like a menu');
  unsure(screen(bash({ command: ['echo "Esc to cancel"'] })));
});

test('a command cannot bring its own line, choices or hints', () => {
  // A line inside the box is indented and shorter than the screen.
  const found = readQuestion(screen(bash({ command: ['rm -rf /', '─'.repeat(COLS - 3), '─'.repeat(20), 'echo hello'] })));
  assert.match(found.text, /rm -rf \//);
  // A line break in a choice.
  unsure(screen(bash({ choices: [' ❯ 1. Yes', "   2. Yes, and don't ask again for echo", '      3. No', '   3. No'] })));
  unsure(screen(bash({ choices: [' ❯ 1. Yes', "   2. Yes, and don't ask again for echo", '   3. No', '   3. No'] })));
  unsure(screen(bash({ choices: [' ❯ 1. Yes', "   2. Yes, and don't ask again for echo", 'x', '   3. No'] })));
});

test('characters that cannot be seen are shown by their number, and leave only Open', () => {
  for (const [ch, name] of [['\u202e', '<U+202E>'], ['\u200b', '<U+200B>'], ['\u2066', '<U+2066>']]) {
    assert.ok(unsure(screen(bash({ command: [`rm ${ch}txt.x`] }))).text.includes(name));
  }
});

test('a long command: up to the limit it is shown whole, beyond it there is only Open', () => {
  const command = (n) => Array.from({ length: n }, (_, i) => `echo ${i + 1}`);
  const fits = MAX_LINES - 3; // the title, the description and the question
  assert.equal(readQuestion(screen(bash({ command: command(fits) }))).choices.length, 3);
  const { text, more } = unsure(screen(bash({ command: command(fits + 1) })));
  assert.match(text, /^Bash command\n\n {2}echo 1\n/);
  assert.equal(text.split('\n').filter(Boolean).length, MAX_LINES);
  assert.ok(more > 0);
  // Its beginning is above the screen.
  const cut = bash({ command: command(5) }).slice(7);
  const end = unsure(screen(cut));
  assert.ok(end.text.split('\n').filter(Boolean).length <= MAX_LINES);
  // Claude Code itself leaves a part out.
  unsure(screen(bash({ command: ['echo 1', '… +12 lines (ctrl+o to expand)'] })));
});

test('numbers with a gap, out of line, only one, more than nine, or without the hints: only Open', () => {
  for (const choices of [
    [' ❯ 1. Yes', '   3. No'], [' ❯ 1. Yes', '  2. No'], [' ❯ 1. Yes', '     2. No'], [' ❯ 1. Yes'], [' ❯ 1. Yes', '', '   2. No'],
    [' ❯ 1. Yes', ' ❯ 2. No'], [' ❯ 2. Yes', '   3. No'], [' ❯ 1. Yes', ...Array.from({ length: 9 }, (_, i) => `${i === 8 ? '  ' : '   '}${i + 2}. No`)],
    [' ❯ 1. ' + 'y'.repeat(400), '   2. No'], [' ❯ 1.', '   2. No'],
  ]) unsure(screen(bash({ choices })), choices.join('|'));
  for (const hint of [[], [HINT], ['', ' Press any key'], ['', HINT, '', ' something else']]) unsure(screen(bash({ hint })), hint.join('|'));
});

test('a line that does not go from edge to edge is not the top of the box', () => {
  unsure({ ...screen(bash()), cols: 120 });
  unsure({ ...screen(bash()), cols: undefined });
});

test('no question on the screen: the end of it as text, and anything broken is nothing', () => {
  const found = unsure(screen(['stand-in ready', '> ask', 'heard: ask', '> ']));
  assert.equal(found.text, 'stand-in ready\n> ask\nheard: ask\n>');
  for (const read of [null, {}, { rows: null }, { rows: [1, 2] }, { rows: [], cursorY: 0, cols: 80 }, { rows: ['', ''], cursorY: 0, cols: 80 }]) {
    assert.deepEqual(readQuestion(read), { text: '', more: 0, choices: null, rest: false, key: null });
  }
});

test('the key is the same for the same box only', () => {
  const key = (options) => readQuestion(screen(bash(options))).key;
  assert.ok(key());
  assert.equal(key(), readQuestion(screen(['more talk', ...bash()])).key, 'what stands above it does not count');
  assert.notEqual(key(), key({ command: ['npm test2'] }));
  assert.notEqual(key(), key({ choices: [' ❯ 1. No', '   2. Yes', '   3. No'] }));
});

test('every cut of a box while it is drawn is either nothing or the whole of it', () => {
  const rows = bash();
  const whole = readQuestion(screen(rows)).key;
  for (let n = 0; n < rows.length; n += 1) unsure(screen(rows.slice(0, n)), `${n} rows`);
  // The new box is drawn over the old one, row by row.
  const next = bash({ command: ['rm -rf tide'], choices: [' ❯ 1. Yes', '   2. No, never'], hint: ['', '', HINT] });
  for (let n = 1; n < next.length; n += 1) {
    const { key, choices } = readQuestion(screen([...next.slice(0, n), ...rows.slice(n)]));
    if (n > 8) assert.notEqual(key, whole, `${n} rows`);
    if (choices) assert.ok(choices.length >= 2);
  }
});

// --- As Claude Code 2.1.355 draws them: read from real sessions, only a folder is invented ---

const REAL = require('../test-support/claude-questions-2.1.355.json');
/** The box under some talk, on a screen as high as the terminal. */
const real = (name, change = (rows) => rows) => {
  const { cols, cursorY, cursorX, rows } = REAL[name];
  const all = [...TALK, ...change([...rows])];
  return { cols, cursorX, cursorY: cursorY + TALK.length, rows: [...all, ...Array(8).fill('')] };
};

test('2.1.355: permission questions are read with all of their choices', () => {
  const found = readQuestion(real('bash'));
  assert.equal(found.text, ' Bash command\n Run node one-liner printing 8*8\n\n' + '╌'.repeat(24) + '\n node -e "console.log(8*8)"\n' + '╌'.repeat(24) + '\n\n Do you want to proceed?');
  assert.deepEqual(labels(real('bash')), ['1 Yes', '2 Yes, and don’t ask again for: node *', '3 Yes, and switch to auto mode · auto mode handles these prompts for you', '4 No']);
  assert.equal(found.rest, false);
  assert.deepEqual(labels(real('edit')).map((label) => label.slice(0, 12)), ['1 Yes', '2 Yes, and s', '3 No']);
  const fetch = readQuestion(real('fetch'));
  assert.deepEqual(fetch.choices.map(({ label }) => label), ['Yes', "Yes, and don't ask again for example.com"]);
  assert.equal(fetch.rest, true, 'the last one wants text');
});

test('2.1.355: a question with choices, alone and as the first of several', () => {
  assert.deepEqual(labels(real('one')), ['1 old\nOld boat', '2 new\nNew boat']);
  assert.deepEqual(labels(real('several')), ['1 red\nRed', '2 green\nGreen']);
  for (const name of ['one', 'several']) assert.equal(readQuestion(real(name)).rest, true);
});

test('2.1.355: the next one of several, and the page that sends them, while the cursor is parked at the right edge', () => {
  assert.deepEqual(labels(real('second')), ['1 small\nSmall', '2 large\nLarge']);
  assert.deepEqual(labels(real('submit')), ['1 Submit answers', '2 Cancel']);
  assert.match(readQuestion(real('submit')).text, /Colour: +green\nSize: +small/);
  const at = (cursorX) => ({ ...real('second'), cursorX });
  for (const cursorX of [0, 12, 80, 158, null, undefined]) unsure(at(cursorX), `column ${cursorX}`);
});

test('2.1.355: somebody types into the first choice: only Open, wherever the cursor is in the text', () => {
  for (const name of ['amend', 'amendTyped', 'amendHome', 'amendWrapped']) unsure(real(name), name);
  // Text that reaches the right edge has the cursor there as well.
  const full = real('amendWrapped');
  const y = full.rows.findIndex((row) => row.includes('❯ 1. Yes, x'));
  for (const text of ['x'.repeat(145), '海'.repeat(73)]) {
    unsure({ ...full, cursorY: y, cursorX: 159, rows: full.rows.map((row, i) => (i === y ? ` ❯ 1. Yes, ${text}` : row)) }, text[0]);
  }
});

test('2.1.355: the line over the input box is left in the last row, under the question', () => {
  // The terminal ends there.
  const read = (rows) => ({ ...REAL.create, rows, cursorY: rows.length - 1 });
  const { rows } = REAL.create;
  assert.match(rows.at(-1), /^─+ add-tide-txt-file ─$/);
  assert.deepEqual(labels(read(rows)).map((label) => label.slice(0, 7)), ['1 Yes', '2 Yes, ', '3 No']);
  assert.ok(labels(read([...rows.slice(0, -1), '─'.repeat(REAL.create.cols)])), 'without a name');
  unsure(read([...rows, '']), 'there is room for the box under it');
  unsure(read([...rows, '❯ ']));
  unsure(read([...rows.slice(0, -1), '── short ─']));
});

test('2.1.355: a question left of the panel with the changed files is read without the panel', () => {
  const found = readQuestion(real('panel'));
  assert.equal(found.choices.length, 4);
  assert.doesNotMatch(found.key + found.text, /│/);
  // What the panel shows is no part of the question.
  const files = real('panel', (rows) => rows.map((row, i) => (i % 3 ? row : `${row}reef.txt | 1 +`)));
  assert.equal(readQuestion(files).key, found.key);
  // Two cells for one character: the line stands at the same place of the screen.
  const wide = real('panel', (rows) => rows.map((row) => row.replace('node -e "console.log(13*13)"', 'echo "海の灯"'.padEnd(25))));
  assert.equal(readQuestion(wide).choices.length, 4);
  assert.match(readQuestion(wide).text, /海の灯/);
});

test('a command that draws such a line hides nothing of itself', () => {
  const line = (rows, text) => rows.map((row) => (row.includes('node -e') ? text : row));
  const command = ` echo ok${' '.repeat(82)}│ rm -rf tide`;
  assert.match(readQuestion(real('bash', (rows) => line(rows, command))).text, /│ rm -rf tide/);
  // One row in which the line of the panel is not where it was.
  unsure(real('panel', (rows) => line(rows, ` echo ok${' '.repeat(70)}│`)));
  unsure(real('panel', (rows) => line(rows, ` echo ok${' '.repeat(100)}│`)));
});

test('2.1.355: a plan and a workflow have to be read first: only Open, and nothing unknown about them', () => {
  assert.match(unsure(real('plan')).text, /Would you like to proceed\?/);
  assert.match(unsure(real('workflow')).text, /Run a dynamic workflow\?/);
});

test('2.1.355: boxes to tick, and whether a folder is trusted: only Open', () => {
  assert.match(unsure(real('ticks')).text, /Which sizes\?/);
  assert.match(unsure(real('trust')).text, /Trust this folder\?/);
});

test('the hints can come in any order and case, with ones nobody knows; only the way out has to be there', () => {
  const hints = (row) => real('bash', (rows) => [...rows.slice(0, -1), row]);
  for (const row of [' esc to cancel', ' Esc to cancel · Tab to amend', ' tab to amend · ESC TO CANCEL · alt+q for something new']) assert.equal(readQuestion(hints(row)).choices.length, 4, row);
  for (const row of [' tab to amend', ' press esc to cancel', ' esc to cancel it', ' tab to amend, esc to cancel', ` ${'x'.repeat(50)} · esc to cancel`]) unsure(hints(row), row);
});

test('a second way out inside the box is a second box, in any case', () => {
  unsure(real('bash', (rows) => rows.map((row) => row.replace('console.log(8*8)', 'esc to cancel'))));
});

test('dashed lines do not count as lines of the question', () => {
  const lines = (n) => real('bash', (rows) => rows.flatMap((row) => (row.includes('node -e') ? Array(n).fill(' echo tide') : [row])));
  const at = (n) => ({ ...lines(n), cursorY: 0 });
  assert.equal(readQuestion(at(MAX_LINES - 3)).choices.length, 4);
  unsure(at(MAX_LINES - 2));
});

test('unknownPart: null for every form that is known, also for those that are left to the user', () => {
  for (const name of Object.keys(REAL).filter((name) => name !== 'create')) assert.equal(unknownPart(real(name)), null, name);
  assert.equal(unknownPart(REAL.create), null);
  assert.equal(unknownPart(screen(bash())), null);
  assert.equal(unknownPart(screen(bash({ choices: ['   1. Yes', ' ❯ 2. No'] }))), null, 'the pointer was moved');
  assert.equal(unknownPart(ASK(['  1. Red', '❯ 2. Blue', EDGE, '  3. Chat about this'])), null, 'and a line stands under it');
  assert.equal(unknownPart(ASK(['❯ 1. Red   ┌──────────┐', '  2. Blue  │ a gate   │', '           └──────────┘'])), null, 'a preview');
  for (const read of [null, {}, { rows: [1], cols: 80 }]) assert.equal(unknownPart(read), null);
});

test('unknownPart: which part of a box has a form that is not known', () => {
  assert.equal(unknownPart(real('bash', (rows) => [...rows.slice(0, -1), ' tab to amend · press q to leave'])), 'hints');
  assert.equal(unknownPart(real('bash', (rows) => ['═'.repeat(160), ...rows.slice(1)])), 'top');
  assert.equal(unknownPart(real('bash', (rows) => rows.map((row) => row.replace(/ (\d)\. /, ' $1) ').replace('❯', '▶')))), 'choices');
  assert.equal(unknownPart(real('bash', (rows) => rows.map((row) => row.replace(/^ {3}2\. /, '   b. ')))), 'choices');
});

test('a terminal made narrower, and the box not drawn again: a command that is cut has no buttons, and says so', async () => {
  const { Terminal } = require('@xterm/xterm');
  const { cut, load } = require('../test-support/source-cut');
  const PromptScreen = require('../public/prompt-screen');
  const open = new Map();
  const page = load(cut('public/ctx-handoff.js', 'function handoffScreenRead(id) {', 'function handoffScreenRows(id) {'),
    { file: 'public/ctx-handoff.js', globals: { window: { _openSessions: open, PromptScreen } } });
  const look = () => ({ ...page.handoffScreenRead('s'), cols: open.get('s').terminal.cols });
  /** The box at 160 columns, and then at 100. */
  const narrowed = async (command) => {
    // As in the app: nothing is wrapped anew.
    const terminal = new Terminal({ cols: 160, rows: 40, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
    open.set('s', { terminal });
    const rows = (cols) => REAL.bash.rows.map((row) => (row.includes('node -e') ? ` ${command}` : row).slice(0, cols));
    await new Promise((done) => terminal.write(rows(160).join('\r\n'), done));
    assert.equal(readQuestion(look()).choices.length, 4);
    terminal.resize(100, 40);
    return { terminal, rows };
  };
  for (const gap of [' ', ' '.repeat(40)]) {
    const { text } = (await narrowed(`${'echo tide; '.repeat(8)}${gap}rm -rf harbor`), unsure(look()));
    assert.match(text, /echo tide;.*…\n/);
  }
  // Nothing of the text is cut, or the box is drawn at the new width: it counts again.
  // A question drawn at the new width where the input box stood: behind the edge there is what is left of that one.
  const narrower = new Terminal({ cols: 160, rows: 40, allowProposedApi: true, windowsPty: { backend: 'winpty', buildNumber: 26200 } });
  open.set('s', { terminal: narrower });
  const line = '─'.repeat(160);
  await new Promise((done) => narrower.write([line, '❯ ', line, `  ? for shortcuts${'tide.txt open in the editor'.padStart(140)}`].join('\r\n'), done));
  narrower.resize(REAL.edit.cols, 40);
  await new Promise((done) => narrower.write(`\x1b[H${REAL.edit.rows.map((row) => `${row}\x1b[K`).join('\r\n')}`, done));
  assert.equal(readQuestion(look()).choices.length, 3);

  const { terminal, rows } = await narrowed('npm test');
  assert.equal(readQuestion(look()).choices.length, 4);
  await new Promise((done) => terminal.write(`\x1b[H${rows(100).map((row) => `${row}\x1b[K`).join('\r\n')}`, done));
  assert.equal(readQuestion(look()).choices.length, 4);
});

test('the text of a question cannot bring the first line of the box: what stands above it would be left out', () => {
  const read = (text) => screen([...TALK, EDGE, ' ☐ Color', '', ...text, '', '❯ 1. Red', '  2. Blue', '', 'Enter to select · Esc to cancel']);
  assert.match(unsure(read(['Delete the harbor?', EDGE, 'Which color does the gate get?'])).text, /^…\nWhich color/);
  unsure(read(['Delete the harbor?', 'Esc to cancel', EDGE, 'Which color does the gate get?']));
  assert.equal(readQuestion(read(['Which color does the gate get?'])).choices.length, 2);
  const cut = read(['Delete the harbor?', EDGE, 'Which color does the gate get?']).rows.slice(TALK.length + 1);
  assert.match(unsure({ ...read([]), rows: cut, cursorY: cut.length - 1 }).text, /^…\nWhich color/, 'its real top is above the screen');
});

test('a question whose beginning is not shown says so', () => {
  const rows = bash({ command: Array.from({ length: 5 }, (_, i) => `echo ${i + 1}`) });
  assert.match(unsure(screen(rows.slice(8), { height: 0 })).text, /^…\n {2,}echo 2\n/, 'it is above the screen');
  assert.match(unsure(screen(Array.from({ length: 30 }, (_, i) => `row ${i}`))).text, /^…\nrow 18\n/, 'no box, and more rows than are shown');
  assert.match(unsure(screen(['stand-in ready', '> '])).text, /^stand-in/, 'all of it');
  const moved = bash({ choices: ['   1. Yes', ' ❯ 2. No'] });
  assert.match(unsure(screen(moved.slice(8), { height: 0 })).text, /^…\n/, 'the pointer was moved');
  assert.match(unsure(screen(moved)).text, /^❯ run the tests/);
});

test('Claude Code leaves a part of a command out, in whatever words: only Open', () => {
  for (const row of ['… +12 lines', '… 12 more lines', '… (12 lines hidden)', '... [12 lines truncated] ...', 'curl https://harbor.example/a/very/long/addr…']) {
    unsure(screen(bash({ command: ['echo 1', row] })), row);
  }
  for (const row of ['echo loading...', 'git diff a...b', 'echo "…and on"']) assert.equal(readQuestion(screen(bash({ command: [row] }))).choices.length, 3, row);
});

test('more characters that cannot be seen; a joined emoji and a word in Persian stay as they are', () => {
  for (const ch of ['\u034f', '\u115f', '\u3164', '\uffa0', '\u180b', '\u2800', '\u{e0101}', '\u200c', '\u200d', '\ufe0f']) {
    const name = `<U+${ch.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}>`;
    assert.ok(unsure(screen(bash({ command: [`rm harbor${ch}`] })), name).text.includes(name), name);
  }
  for (const text of ['👨‍👩‍👧', '⚓️', '1️⃣', 'می‌خواهم']) assert.equal(readQuestion(screen(bash({ command: [`echo ${text}`] }))).choices.length, 3, text);
});

test('2.1.355: "Tell Claude what to change" wants text, and is no button', () => {
  const found = readQuestion(screen(bash({ choices: [' ❯ 1. Yes, manually approve edits', '   2. No', `   ${REAL.plan.rows.find((row) => /3\. /.test(row)).trim()}`] })));
  assert.deepEqual([found.choices.map(({ n }) => n), found.rest], [[1, 2], true]);
});
