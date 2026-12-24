const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const FILE = path.join(__dirname, '..', 'public', 'prompt-screen.js');
const { PROMPT_MARKS, promptScreen, boxWidth } = require('../public/prompt-screen');

const P = '\u276f';                 // the prompt pointer
const NB = '\u00a0';                // the no-break space the program puts after it
const COLS = 146;
const RULE = '\u2500'.repeat(COLS);
const TOP_ULTRA = '\u2500'.repeat(134) + ' ultracode \u2500';   // the box's top line while ultracode is on
const echo = (text) => (P + ' ' + text).padEnd(COLS);          // a prompt repeated in the conversation

// A 55-row screen from { row: text }; every other row is blank.
function screen(map, cursorY) {
  const rows = new Array(55).fill('');
  for (const [y, text] of Object.entries(map)) rows[Number(y)] = text;
  return { rows, cursorY };
}
const BANNER = {
  1: ' \u2590\u259b\u2588\u2588\u2588\u259b\u2588   Claude Code v2.1.289',
  2: '\u259d\u259c\u2588\u2588\u2588\u2588\u2588\u2588\u2580  Opus 5.5 with xhigh effort \u00b7 Claude Max',
  3: ' \u259d\u259d   \u259d\u259d   C:\\proj',
};
const STATUS = {
  53: '  Opus 5.5\u00b7xhigh \u00b7 ctx 50K/1M 5% ' + '\u2591'.repeat(10),
  54: '  \u23f5\u23f5 auto mode on (shift+tab to cycle) \u00b7 \u2190 2 agents',
};
const BOX = { 50: RULE, 51: P + NB, 52: RULE };
const TURN_1 = { 6: echo('Reply with the single word ok'), 8: '\u25cf ok', 10: '\u273b Worked for 6s \u00b7 done 6:38 AM' };
const TURN_2 = { 12: echo('/effort ultracode'), 13: '  \u23bf  Ultracode on (this session only): dynamic workflows on every task. Effort stays xhigh.' };
const TURN_3 = { 15: echo('Reply with the single word ok'), 17: '\u25cf ok', 19: '\u273b Brewed for 8s \u00b7 done 6:42 AM' };
const PANEL = {
  40: RULE,
  41: '  Teach auto mode about your environment?',
  43: '  Auto mode works better when it knows your environment. Takes about a minute.',
  45: '  ' + P + ' 1. Yes',
  46: '    2. Not now',
  47: "    3. Don't show again",
  49: '  Enter to confirm \u00b7 Esc to cancel',
};

const S02C = screen({ ...BANNER, ...TURN_1, ...BOX, ...STATUS }, 51);                  // empty prompt after a turn
const S02SAY = screen({ ...BANNER, ...TURN_1, ...PANEL, ...BOX, ...STATUS }, 53);      // a question is open
const S01STATUS = screen({ ...BANNER, 49: ' '.repeat(127) + '\u25c9 xhigh \u00b7 /effort  ',
  50: RULE, 51: P + NB + 'Try "how does <filepath> work?"', 52: RULE, ...STATUS }, 51); // fresh session, grey hint
const S04B = screen({ ...BANNER, ...TURN_1, ...TURN_2, 50: TOP_ULTRA, 51: P + NB, 52: RULE, ...STATUS }, 51);
const S04D = screen({ ...BANNER, ...TURN_1, ...TURN_2, ...TURN_3, 50: TOP_ULTRA, 51: P + NB, 52: RULE, ...STATUS }, 51);
const S06A = screen({ ...BANNER, ...TURN_1, ...TURN_2, ...TURN_3,
  21: echo('/effort ultracode off'), 22: '  \u23bf  Ultracode off. Effort stays xhigh.',
  24: echo('C:/Program Files/Git/clear'),
  47: '\u273b Transmogrifying\u2026 (running UserPromptSubmit hook \u00b7 4s)',
  48: '  \u23bf ' + NB + 'Tip: Use git worktrees to run multiple Claude sessions in parallel.',
  ...BOX, ...STATUS }, 51);                                                            // a turn is running
const S06D = screen({ ...BANNER, 6: echo('/clear'), ...BOX, ...STATUS }, 51);          // empty prompt after /clear

// A copy of a screen with some rows replaced and, when given, another cursor row.
const change = (s, map, cursorY = s.cursorY) => {
  const rows = s.rows.slice();
  for (const [y, text] of Object.entries(map)) rows[Number(y)] = text;
  return { rows, cursorY };
};
const stateOf = (read) => {
  const result = promptScreen(read);
  assert.equal(typeof result.why, 'string');
  assert.ok(result.why.length > 0, 'every answer says why');
  return result.state;
};

test('prompt-screen: the file loads under plain Node and puts the same object on window.PromptScreen', () => {
  assert.equal(typeof promptScreen, 'function');
  const context = vm.createContext({ window: {} });
  vm.runInContext(fs.readFileSync(FILE, 'utf8'), context);
  // Only the two names of this commit are asked for: task 08 adds a third to the same object.
  assert.equal(typeof context.window.PromptScreen.promptScreen, 'function');
  assert.equal(context.window.PromptScreen.PROMPT_MARKS.readOn, '2.1.355');
  assert.equal(context.window.PromptScreen.promptScreen(null).state, 'unknown');
});

test('prompt-screen: the marks say which Claude Code version they were read on', () => {
  assert.equal(PROMPT_MARKS.readOn, '2.1.355');
  assert.equal(PROMPT_MARKS.POINTER, '\u276f');
  assert.equal(Object.isFrozen(PROMPT_MARKS), true);
});

test('prompt-screen: promptScreen reads the recorded screens (rebuilt to 55 rows)', () => {
  for (const [name, s] of [['02c', S02C], ['04b', S04B], ['04d', S04D], ['06d', S06D]]) assert.equal(stateOf(s), 'empty', name);
  assert.equal(stateOf(S02SAY), 'question');
  assert.equal(stateOf(S01STATUS), 'draft');
  assert.equal(stateOf(S06A), 'working');
  const COMPACTING = '\u273b Compacting conversation\u2026 (esc to interrupt)';
  assert.equal(stateOf(change(S06A, { 47: COMPACTING })), 'working');
  assert.equal(stateOf(change(S06A, { 47: '', 48: '', 33: COMPACTING })), 'working', '18 rows above the box');
  // It is the working row that decides: without it the same screen is an empty prompt.
  assert.equal(stateOf(change(S06A, { 47: '', 48: '' })), 'empty');
  // 22 rows above the box is outside the 20 rows that are searched.
  assert.equal(stateOf(change(S06A, { 47: '', 48: '', 29: COMPACTING })), 'empty');
});

test("prompt-screen: promptScreen never says 'empty' on a doubt", () => {
  const doubts = {
    'null': null,
    'undefined': undefined,
    'no rows': { rows: [], cursorY: 0 },
    'two rows': { rows: [RULE, P + NB], cursorY: 1 },
    'rows that are not a list': { rows: 'x', cursorY: 51 },
    'the cursor on another row': change(S02C, {}, 53),
    'no cursor row': change(S02C, {}, null),
    'a cursor row that is not a number': change(S02C, {}, '51'),
    'no rule row above the pointer row': change(S02C, { 50: '' }),
    'no rule row below the pointer row': change(S02C, { 52: '' }),
    'two input boxes': change(S02C, { 44: RULE, 45: P + NB, 46: RULE }),
  };
  for (const [name, read] of Object.entries(doubts)) assert.equal(stateOf(read), 'unknown', name);
});

test('prompt-screen: an empty box is the pointer with only blanks after it, the no-break space included', () => {
  for (const box of [P, P + NB, P + ' ', P + NB + NB + ' ']) assert.equal(stateOf(change(S02C, { 51: box })), 'empty', JSON.stringify(box));
  for (const box of [P + NB + 'x', P + ' fix the tests', P + NB + 'Try "how does <filepath> work?"']) {
    assert.equal(stateOf(change(S02C, { 51: box })), 'draft', JSON.stringify(box));
  }
});

test('prompt-screen: with no input box drawn, question words in the bottom 20 rows are a question, and higher up they are not', () => {
  const noBox = { 50: '', 51: '', 52: '' };
  assert.equal(stateOf(change(S02SAY, noBox)), 'question');
  const higher = change(S02C, { ...noBox, 20: '  ' + P + ' 1. Yes', 22: '  Enter to confirm \u00b7 Esc to cancel' });
  assert.equal(stateOf(higher), 'unknown');
});

test('prompt-screen: words in the conversation do not trip the check', () => {
  const quoted = { 40: RULE, 41: '  The menu looked like this:', 43: '  ' + P + ' 1. Yes', 45: '  Enter to confirm \u00b7 Esc to cancel' };
  // (a) a column-0 row between the quoted menu and the box: no panel.
  assert.equal(stateOf(change(S06D, { ...quoted, 47: '\u273b Worked for 6s \u00b7 done 6:38 AM' })), 'empty');
  // (b) the rule and the indented rows run up to the box, cursor in the box: not a question, and not empty.
  assert.equal(stateOf(change(S06D, quoted)), 'unknown');
  // (c) the recorded question with the cursor moved into the box.
  assert.equal(stateOf(change(S02SAY, {}, 51)), 'unknown');
});

test('prompt-screen: index.html loads prompt-screen.js directly above ctx-handoff.js, once', () => {
  const lines = fs.readFileSync(path.join(__dirname, '..', 'public', 'index.html'), 'utf8').split(/\r?\n/).map(line => line.trim());
  const at = lines.indexOf('<script defer src="ctx-handoff.js"></script>');
  assert.notEqual(at, -1);
  assert.equal(lines[at - 1], '<script defer src="prompt-screen.js"></script>');
  assert.equal(lines.filter(line => line === '<script defer src="prompt-screen.js"></script>').length, 1);
});

test('prompt-screen: a draft that takes more than one row is never an empty prompt and never a question', () => {
  // Rows 49 to 52: the rule, the pointer with the first row of a long draft, the draft's second row, the rule.
  // How Claude Code 2.1.289 draws a draft of two rows was not recorded. This test needs one thing of it only:
  // the row directly below the pointer row is not a rule row.
  const wrapped = change(S02C, {
    49: RULE,
    50: P + NB + 'a long first line of a prompt that runs to the right edge of the input box and',
    51: '  goes on in a second row',
    52: RULE,
  });
  assert.equal(stateOf(wrapped), 'unknown', 'the cursor on the last row of the draft');
  assert.equal(stateOf(change(wrapped, {}, 50)), 'unknown', 'the cursor on its first row');
});

test('prompt-screen: a short screen is read like a tall one: the two walks above the box end at row 0', () => {
  // 14 rows: the banner, one finished turn, the input box on rows 10 to 12, one status row.
  const short = (map, cursorY) => {
    const rows = new Array(14).fill('');
    for (const [y, text] of Object.entries(map)) rows[Number(y)] = text;
    return { rows, cursorY };
  };
  const SMALL = { 1: BANNER[1], 2: BANNER[2], 3: BANNER[3], 5: echo('Reply with the single word ok'), 7: TURN_1[8],
    10: RULE, 11: P + NB, 12: RULE, 13: STATUS[53] };
  assert.equal(stateOf(short(SMALL, 11)), 'empty');
  assert.equal(stateOf(short({ ...SMALL, 9: S06A.rows[47] }, 11)), 'working', 'the working row of the recording, two rows above the box');
  assert.equal(stateOf(short({ ...SMALL, 11: P + NB + 'fix the tests' }, 11)), 'draft');
  // Nothing but blank rows above the box: both walks run to the top of the screen and stop there.
  assert.equal(stateOf({ rows: ['', '', RULE, P + NB, RULE, STATUS[53]], cursorY: 3 }), 'empty');
});

test('prompt-screen: a row that is not text is a doubt, wherever it stands', () => {
  assert.equal(stateOf({ rows: [1, null, {}, 'x'], cursorY: 1 }), 'unknown');
  for (const bad of [null, undefined, 7, {}, ['x']]) {
    assert.equal(stateOf(change(S02C, { 20: bad })), 'unknown', 'row 20 of an empty prompt is ' + JSON.stringify(bad));
  }
});

// ── echoSeen (ready state, commit 3) ───────────────────────────────────────
// P (the pointer) and RULE (a rule row, edge to edge) are declared at the top of this file, by task 07.
const { echoSeen } = require('../public/prompt-screen');
const HANDOFF = 'Write the context handoff now. [ctx-handoff:request]';
// A screen that ends in the input box: `box` are its rows (one, or more when the line wraps).
const screenWith = (box, above = ['\u25cf ok', '', '\u273b Worked for 6s']) => {
  const rows = [...above, RULE, ...box, RULE, '  status'];
  return { rows, cursorY: above.length + box.length };   // the cursor on the last row of the box
};

test('prompt-screen: echoSeen is true when the typed text shows in the input box at the cursor row', () => {
  assert.equal(echoSeen(screenWith([P + '\u00a0/effort ultracode']), '/effort ultracode'), true);
  assert.equal(echoSeen(screenWith([P + '\u00a0' + HANDOFF]), HANDOFF), true);
  assert.equal(echoSeen(screenWith([P + ' ' + HANDOFF.replace(/ /g, '  ')]), HANDOFF), true, 'spacing does not matter');
  assert.equal(echoSeen(screenWith([P + '\u00a0/effort ultracode   a grey suggestion']), '/effort ultracode'), true, 'text after it is allowed');
  assert.equal(echoSeen(screenWith([P + '\u00a0/effort ultracode off']), '/effort ultracode'), true, 'more text after it is not the line a second time');
  // A long line wraps: the rows from the pointer row to the cursor row are read as one.
  assert.equal(echoSeen(screenWith([P + '\u00a0' + HANDOFF.slice(0, 30), HANDOFF.slice(30)]), HANDOFF), true);
  assert.equal(echoSeen(screenWith([P + '\u00a0' + HANDOFF.slice(0, 10), HANDOFF.slice(10, 20), HANDOFF.slice(20, 30), HANDOFF.slice(30)]), HANDOFF), true, 'the pointer row three rows above the cursor');
});

test('prompt-screen: echoSeen is false on every doubt', () => {
  const text = '/effort ultracode';
  assert.equal(echoSeen(screenWith([P + '\u00a0']), text), false, 'an empty box');
  assert.equal(echoSeen(screenWith([P + '\u00a0my own text' + text]), text), false, 'the line typed after a draft');
  assert.equal(echoSeen(screenWith([P + '\u00a0/effort ultra']), text), false, 'only part of it yet');
  // CK-I: the typed line twice in a row. The app's own unsent line was in the box when it was typed again.
  assert.equal(echoSeen(screenWith([P + '\u00a0' + text + text]), text), false, 'the line twice in a row');
  assert.equal(echoSeen(screenWith([P + '\u00a0' + HANDOFF + ' ' + HANDOFF.slice(0, 20), HANDOFF.slice(20)]), HANDOFF), false, 'twice, the second copy wrapped onto the next row');
  assert.equal(echoSeen(screenWith([P + '\u00a0' + text]), ''), false, 'no text to look for');
  assert.equal(echoSeen(null, text), false);
  assert.equal(echoSeen({ rows: null, cursorY: 3 }, text), false);
  assert.equal(echoSeen({ ...screenWith([P + '\u00a0' + text]), cursorY: null }, text), false, 'no cursor row');
  assert.equal(echoSeen({ ...screenWith([P + '\u00a0' + text]), cursorY: 99 }, text), false, 'a cursor row off the screen');
  // A prompt echoed in the conversation starts with the pointer too, but has no rule row above it.
  assert.equal(echoSeen({ rows: ['\u25cf ok', P + ' ' + text, '', RULE, P + '\u00a0', RULE], cursorY: 1 }, text), false);
  // The pointer row more than three rows above the cursor is not looked for.
  const five = [P + '\u00a0' + HANDOFF.slice(0, 10), HANDOFF.slice(10, 20), HANDOFF.slice(20, 30), HANDOFF.slice(30, 40), HANDOFF.slice(40)];
  assert.equal(echoSeen(screenWith(five), HANDOFF), false);
});

test('prompt-screen: echoSeen reads the cursor row, not a menu row under the box', () => {
  const text = '/effort ultracode';
  const menu = (boxText) => {
    const rows = ['\u25cf ok', '', RULE, P + '\u00a0' + boxText, RULE, P + ' /effort ultracode   Turn ultracode on', '  /effort high'];
    return { rows, cursorY: 3 };
  };
  assert.equal(echoSeen(menu(text), text), true, 'the box holds the text; the menu under it does not matter');
  assert.equal(echoSeen(menu(''), text), false, 'the text is only in the menu row');
});

test('prompt-screen: echoSeen is false while a question panel is open above the box', () => {
  const text = '/effort ultracode';
  const rows = ['\u273b Worked for 6s', RULE, '  Do you want to proceed?', '  ' + P + ' 1. Yes', '    2. No', '',
    '  Enter to confirm \u00b7 Esc to cancel', RULE, P + '\u00a0' + text, RULE, '  status'];
  assert.equal(echoSeen({ rows, cursorY: 8 }, text), false, 'the cursor on the box');
  assert.equal(echoSeen({ rows, cursorY: 10 }, text), false, 'the cursor under the box, as the recorded question had it');
  // The same rows without the panel: seen.
  const plain = ['\u273b Worked for 6s', '', '', '', '', '', '', RULE, P + '\u00a0' + text, RULE, '  status'];
  assert.equal(echoSeen({ rows: plain, cursorY: 8 }, text), true);
});

test('a question near the top of a tall window is seen: the rows are counted from the last written one', () => {
  const { promptScreen } = require('../public/prompt-screen');
  const rows = ['heard: "menu"', '─'.repeat(40), ' Do you want to proceed?', ' ❯ 1. Yes', '   2. No', '', ' Enter to confirm · Esc to cancel'];
  assert.equal(promptScreen({ rows: [...rows, ...Array(50).fill('')], cursorY: 6 }).state, 'question');
  // One that has scrolled far up is still an old one.
  assert.equal(promptScreen({ rows: [...rows, ...Array(25).fill('output'), ''], cursorY: 31 }).state, 'unknown');
});

test('boxWidth: what the program draws beside its input box is not part of the box', () => {
  const line = (n) => '\u2500'.repeat(n);
  const beside = [line(96) + '   /\\_/\\', `${P} look at`.padEnd(99) + '( o.o )', '  the harbor'.padEnd(99) + ' > ^ <', line(96) + '   Name'];
  assert.equal(boxWidth(['', ...beside, '  manual mode on']), 96);
  assert.equal(boxWidth(['', beside[0], beside[1], line(96), '']), 96, 'only beside the upper line');
  assert.equal(boxWidth(['', line(86) + ' ultracode \u2500' + '   /\\_/\\', beside[1], beside[3], '']), 0, 'the lines do not end at one place');
  assert.equal(boxWidth(['', line(84) + ' ultracode \u2500' + '   /\\_/\\', beside[1], beside[3], '']), 96, 'words in the upper line');
  for (const { rows } of [S02C, S04B, S06A, S02SAY]) assert.equal(boxWidth(rows), 0, 'nothing beside it');
  assert.equal(boxWidth([line(96) + '  x', 'no box here', line(96)]), 0);
});

test('the example in an empty box is no draft while the cursor stands before it', () => {
  const at = (cursorX) => promptScreen({ ...S01STATUS, cursorX }).state;
  assert.deepEqual([2, 5, null, undefined].map(at), ['empty', 'draft', 'draft', 'draft']);
  const other = withText(S01STATUS, 'fix the pier');
  assert.equal(promptScreen({ ...other, cursorX: 2 }).state, 'draft', 'typed text with the cursor moved to its start');
});

function withText(read, text) {
  const rows = [...read.rows];
  rows[read.cursorY] = P + NB + text;
  return { ...read, rows };
}

// ── a running turn, a suggestion, and what the box holds (message all) ─────
const { solidRows, boxState } = require('../public/prompt-screen');

// The box of S02C / S06A holding `box`; with `solid`, that row as solidRows would give it.
const boxed = (s, box, solid) => {
  const read = change(s, { 51: box });
  if (solid !== undefined) read.solid = { 51: solid };
  return read;
};

test('a running turn with text in the box stays unknown', () => {
  assert.equal(stateOf(boxed(S06A, P + NB + 'fix it')), 'unknown');
});

test('only a suggestion is an empty box, and working above a running turn', () => {
  assert.equal(stateOf(boxed(S02C, P + NB + 'keep going', P)), 'empty');
  assert.equal(stateOf(boxed(S06A, P + NB + 'keep going', P)), 'working');
});

test('letters typed before the suggestion are a draft', () => {
  assert.equal(stateOf(boxed(S02C, P + NB + 'keep going', P + NB + 'ke')), 'draft');
  assert.equal(stateOf(boxed(S06A, P + NB + 'keep going', P + NB + 'ke')), 'unknown');
});

test('a reference is a draft however it is drawn', () => {
  for (const box of [P + NB + '[Image #1]', P + NB + '[Pasted text #2 +4 lines]']) {
    assert.equal(stateOf(boxed(S02C, box, P)), 'draft', box);
  }
});

test('without solid the box is read as before', () => {
  assert.equal(stateOf(boxed(S02C, P + NB + 'keep going')), 'draft');
});

// A terminal line from [text, look] parts; a wide character takes a second cell of width 0.
const WIDE = '\u6f22';
function cellLine(...parts) {
  const cells = [];
  for (const [text, look = {}] of parts) {
    for (const chars of text) {
      const wide = chars === WIDE;
      cells.push({ getChars: () => chars, getWidth: () => (wide ? 2 : 1), isDim: () => (look.dim ? 1 : 0), isFgRGB: () => look.rgb !== undefined, getFgColor: () => look.rgb ?? -1 });
      if (wide) cells.push({ getChars: () => '', getWidth: () => 0, isDim: () => 0, isFgRGB: () => false, getFgColor: () => -1 });
    }
  }
  return { length: cells.length, getCell: (x) => cells[x] };
}

test('solidRows blanks dim cells and nothing else', () => {
  const line = cellLine([P + NB + 'ab'], ['cd', { dim: true }], [WIDE], ['ef', { rgb: 0x888888 }]);
  assert.deepEqual(solidRows(S02C.rows, 51, (y) => (y === 51 ? line : null)), { 51: P + NB + 'ab  ' + WIDE + 'ef' });
});

test('solidRows gives every row of a box of several, and stops at the box width', () => {
  const rows = ['', RULE, P + NB + 'one', '  two', RULE];
  const lines = { 2: cellLine([P + NB + 'one'], ['  beside']), 3: cellLine(['  '], ['two', { dim: true }], ['  beside']) };
  assert.deepEqual(solidRows(rows, 3, (y) => lines[y], 6), { 2: P + NB + 'one', 3: '' });
});

test('solidRows: no box, no cell reader, a missing cell', () => {
  const line = cellLine([P + NB + 'ab']);
  assert.deepEqual(solidRows(S02C.rows, 53, () => line), {}, 'the cursor outside a box');
  assert.deepEqual(solidRows(S02C.rows, 51, () => ({ length: 4, translateToString: () => '' })), {}, 'a line without getCell');
  assert.deepEqual(solidRows(S02C.rows, 51, () => ({ length: 4, getCell: () => undefined })), {}, 'a missing cell');
  assert.deepEqual(solidRows(S02C.rows, 51, () => undefined), {}, 'no line');
});

const boxRead = (...rows) => ({ rows: ['\u25cf ok', '', RULE, ...rows, RULE, '  status'], cursorY: 2 + rows.length });

test('boxState: ours', () => {
  assert.equal(boxState(boxRead(P + NB + 'run the tests'), 'run the tests'), 'ours');
  assert.equal(boxState(boxRead(P + NB + 'one', '  two', '  three'), 'one\ntwo\nthree'), 'ours');
  assert.equal(boxState(boxRead(P + NB + '[Pasted text #3 +5 lines]'), 'a\nb\nc\nd\ne\nf'), 'ours');
  assert.equal(boxState(boxRead(P + NB + 'a long li', '  ne of text'), 'a long line of text'), 'ours', 'wrapped inside a word');
  assert.equal(boxState({ ...boxRead(P + NB + 'one', '  two'), cursorY: 3 }, 'one\ntwo'), 'ours', 'the cursor on the first row');
});

test('boxState: anything more is other', () => {
  const text = 'run the tests';
  for (const held of [text + ' and', text + text, text.slice(0, 7), '[Pasted text #1 +3 lines] and', '[Pasted text #1 +3 lines][Pasted text #2 +3 lines]']) {
    assert.equal(boxState(boxRead(P + NB + held), text), 'other', held);
  }
});

test('boxState: a draft beside our text is other, also when it is drawn like a suggestion', () => {
  const text = 'run the tests';
  const after = boxRead(P + NB + text + ' mine');
  after.solid = { 3: P + NB + text };
  assert.equal(boxState(after, text), 'other');
  const before = boxRead(P + NB + 'mine ' + text);
  before.solid = { 3: P + NB + '     ' + text };
  assert.equal(boxState(before, text), 'other');
});

test('boxState: empty', () => {
  assert.equal(boxState(boxRead(P + NB), 'run the tests'), 'empty');
  assert.equal(boxState({ ...boxRead(P + NB + 'keep going'), solid: { 3: P } }, 'run the tests'), 'empty');
  assert.equal(boxState({ ...boxRead(P + NB + 'Try "how does <filepath> work?"'), cursorX: 2 }, 'run the tests'), 'empty');
});

test('boxState: no box is none', () => {
  const text = '/effort ultracode';
  assert.equal(boxState({ rows: ['\u25cf ok', P + NB + text, ''], cursorY: 1 }, text), 'none', 'no rule rows');
  assert.equal(boxState({ ...boxRead(P + NB + text), cursorY: null }, text), 'none', 'no cursor');
  const panel = ['\u273b Worked for 6s', RULE, '  Do you want to proceed?', '  ' + P + ' 1. Yes', '    2. No', '',
    '  Enter to confirm \u00b7 Esc to cancel', RULE, P + NB + text, RULE, '  status'];
  assert.equal(boxState({ rows: panel, cursorY: 8 }, text), 'none', 'a question panel above the box');
  const menu = boxRead(P + NB + 'run the tests');
  menu.rows.push('  Enter to confirm \u00b7 Esc to cancel');
  assert.equal(boxState(menu, 'run the tests'), 'none', 'the line of a menu under the box');
  menu.rows[menu.rows.length - 1] = '  enter to confirm \u00b7 esc to cancel';
  assert.equal(boxState(menu, 'run the tests'), 'none', 'the same in the words of 2.1.355');
  assert.equal(boxState(boxRead('! ' + text), text), 'none', 'a box for the shell');
  assert.equal(boxState(null, text), 'none');
});

// As 2.1.355 draws them. Only the folder is invented.
const EDGE = '\u2500'.repeat(160);
const TRUST = { 1: EDGE, 2: ' Trust this folder?', 4: ' C:\\proj\\quay', 6: ' Files here can run code without asking. Learn more',
  8: ' ' + P + ' No, exit', 9: '   Yes, I trust this folder', 11: ' enter to confirm \u00b7 esc to cancel' };

test('a question is known by the line under it, in the wording of today and of before', () => {
  // The pointer is on a choice without a number, so only that line tells.
  assert.equal(promptScreen(screen(TRUST, 11)).state, 'question');
  for (const line of [
    ' tab to amend \u00b7 ctrl+x r to report unwanted prompt \u00b7 esc to cancel',
    '  \u2191/\u2193 to navigate \u00b7 enter to select \u00b7 esc to cancel',
    '  \u2191/\u2193 to navigate \u00b7 \u2190/\u2192 to switch \u00b7 enter to select \u00b7 esc to cancel',
    ' Esc to cancel \u00b7 Tab to amend',
    ' Enter to confirm',
  ]) assert.equal(promptScreen(screen({ ...TRUST, 11: line }, 11)).state, 'question', line);
  assert.equal(promptScreen(screen({ ...TRUST, 11: ' something else' }, 11)).state, 'unknown');
  // In a panel over the input box, too.
  const panel = { 45: '  ' + P + ' Yes', 46: '    Not now', 47: '', 49: '  enter to confirm \u00b7 esc to cancel' };
  assert.equal(promptScreen(screen({ ...BANNER, ...TURN_1, ...PANEL, ...panel, ...BOX, ...STATUS }, 53)).state, 'question');
});

test('the words of that line in the conversation make no question of an empty prompt', () => {
  const talk = { 17: '\u25cf Press enter to confirm, or esc to cancel.' };
  assert.equal(promptScreen(screen({ ...BANNER, ...TURN_1, ...talk, ...BOX, ...STATUS }, 51)).state, 'empty');
});

test('an empty box says when it shows an example, and when a draft was put aside', () => {
  const read = (box, below = '') => ({ rows: ['done', '', RULE, box, RULE, below, ''], cursorY: 3, cursorX: 2 });
  assert.deepEqual([promptScreen(read('\u276f ')).isShown, promptScreen(read('\u276f Try "mend the lamp"')).isShown], [undefined, true]);
  assert.equal(promptScreen(read('\u276f ', '  \u203a Stashed (auto-restores after submit)')).isPutAside, true);
  assert.equal(promptScreen(read('\u276f ', '  ? for shortcuts')).isPutAside, undefined);
});

// Read on 2.1.358: after the turn, while something of it goes on in the background.
test('a session whose workflow or agent still runs after its turn has an empty prompt, and one in a turn has not', () => {
  for (const [line, state] of [['\u273b Waiting for 1 dynamic workflow to finish', 'empty'], ['\u273b Waiting for 1 background agent to finish', 'empty'],
    ['\u273b Cogitated for 6s \u00b7 done 6:42 AM \u00b7 1 shell still running', 'empty'], ['\u273d Discombobulating\u2026 (7s \u00b7 \u2193 619 tokens)', 'working']]) {
    assert.equal(promptScreen({ ...screen({ ...BANNER, ...TURN_1, 48: line, ...BOX, ...STATUS }, 51), cols: COLS }).state, state, line);
  }
});
