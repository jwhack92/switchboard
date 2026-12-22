'use strict';
// @files and /commands in a text field: public/complete-paths.js, public/at-path.js. That the
// letters, the list and the program really meet is in the smoke check (scripts/smoke/complete-paths.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { keyPage } = require('../test-support/key-page');
const { ELEMENTS } = require('../test-support/page-elements');
const { tokenAt } = require('../public/complete-paths');
const { atPath } = require('../public/at-path');
const CommandList = require('../public/command-list');

const SOURCE = fs.readFileSync(path.join(__dirname, '../public/complete-paths.js'), 'utf8');

/** "|" is the caret. → 'kind:what would be replaced:typed', or null. */
function token(text, options) {
  const at = text.indexOf('|');
  const whole = text.replace('|', '');
  const found = tokenAt(whole, at, options);
  return found && `${found.kind}:${whole.slice(found.start, found.end)}:${found.typed}`;
}

test('"@" counts at the start and after a blank, "/" at the very start only', () => {
  assert.equal(token('@|'), 'path:@:');
  assert.equal(token('look at @src/a|'), 'path:@src/a:src/a');
  assert.equal(token('one\n@a| two'), 'path:@a:a');
  assert.equal(token('me@home|'), null);
  assert.equal(token('@a b|'), null);
  assert.equal(token('@"my notes/a|"'), 'path:@"my notes/a":my notes/a');
  assert.equal(token('@"my n|'), 'path:@"my n:my n');
  assert.equal(token('@"a b.js"|'), null, 'it is whole');
  assert.equal(token('/|'), 'command:/:');
  assert.equal(token('/rev| this'), 'command:/rev:rev');
  assert.equal(token(' /rev|'), null);
  assert.equal(token('/review @a|'), 'path:@a:a');
  assert.equal(token('/rev|', { commands: false }), null);
  assert.equal(token('|/rev'), null);
});

test('nothing that stands behind the caret would be lost', () => {
  for (const text of ['@|word', '@sr|c', '/re|view', '@"a|b"', '@"a|"b']) assert.equal(token(text), null, text);
});

test('a path has quotation marks when Claude Code would cut it off without', () => {
  assert.equal(atPath('src/app.js'), '@src/app.js');
  assert.equal(atPath('node/@types/a-b_c+d.d.ts'), '@node/@types/a-b_c+d.d.ts');
  for (const name of ['my notes/a.md', 'größe', 'a(1)', 'app/[id]/page.tsx', 'a,b']) assert.equal(atPath(name), `@"${name}"`);
  assert.equal(atPath('a"b'), null);
  assert.equal(atPath(''), null);
});

const settle = async () => { for (let i = 0; i < 30; i++) await null; };
const FILES = [{ path: 'src', folder: true, marks: [] }, { path: 'src/app.js', folder: false, marks: [[4, 7]] }, { path: 'my notes/a b.md', folder: false, marks: [] }, { path: 'my notes', folder: true, marks: [] }];
const COMMANDS = [{ kind: 'command', text: '/review', takes: '[pr]', what: 'Look <b>', from: 'You' }, { kind: 'command', text: '/run', takes: '', what: '', from: 'You' }, { kind: 'agent', text: '@agent-x', takes: '', what: '', from: 'You' }];

/** A field in a dialog. answer(request): what main says about files. */
function boot({ answer = () => ({ items: FILES }), folder = '/w', options = {} } = {}) {
  const page = keyPage();
  const proto = Object.getPrototypeOf(page.make('div', { parent: null }));
  Object.defineProperty(proto, 'innerHTML', { set() {} });
  proto.setSelectionRange = function (from, to) { this.selectionStart = from; this.selectionEnd = to; };
  const dialog = page.make('div', { attrs: { role: 'dialog' } });
  const field = page.make('textarea', { parent: dialog });
  const asked = [];
  const outside = [];
  dialog.addEventListener('keydown', (e) => outside.push(e.key));
  Object.assign(page.window, {
    CommandList, AtPath: { atPath },
    api: { completePaths: async (request) => { asked.push(request); return answer(request); }, getFolderCommands: async (at) => { asked.push(at); return { commands: COMMANDS }; } },
    SavedPrompts: {
      insertIntoField(at, text) {
        const { selectionStart: from, selectionEnd: to } = at;
        at.value = at.value.slice(0, from) + text + at.value.slice(to);
        at.setSelectionRange(from + text.length, from + text.length);
        page.dispatch(at, { type: 'input', inputType: 'insertText', data: text });
      },
    },
  });
  vm.runInContext(ELEMENTS + SOURCE, vm.createContext({ ...page.globals, console }));
  page.window.CompletePaths.attach(field, { folder: () => folder, ...options });
  field.focus();
  const put = (value, more = {}) => {
    const at = value.includes('|') ? value.indexOf('|') : value.length;
    field.value = value.replace('|', '');
    field.setSelectionRange(at, at);
    page.dispatch(field, { type: 'input', inputType: 'insertText', data: 'x', ...more });
  };
  const all = (selector) => page.document.querySelectorAll(selector);
  return {
    ...page, field, asked, outside, put, dialog,
    type: async (value, more) => { put(value, more); await settle(); },
    rows: () => all('.cp-row').map((row) => row.children.map((part) => part.textContent).filter(Boolean).join(' | ')),
    chosen: () => all('.cp-row').findIndex((row) => row.classList.contains('selected')),
    note: () => all('.cp-note')[0]?.textContent, isOpen: () => all('.cp').length > 0,
    text: () => `${field.value.slice(0, field.selectionStart)}|${field.value.slice(field.selectionStart)}`,
  };
}

test('nothing is asked before "@" or "/" is typed', async () => {
  const at = boot();
  await at.type('look at a@b and 1/2');
  assert.deepEqual([at.asked, at.isOpen()], [[], false]);
  await at.type('look at @');
  assert.deepEqual(JSON.parse(JSON.stringify(at.asked)), [{ root: '/w', words: '', more: false }]);
  assert.deepEqual(at.rows(), ['src/', 'app.js | src', 'a b.md | my notes', 'my notes/']);
});

test('the arrows choose, a screen reader hears it, and Enter takes it and sends nothing', async () => {
  const at = boot();
  await at.type('look at @a');
  assert.equal(at.field.getAttribute('role'), 'combobox');
  assert.equal(at.field.getAttribute('aria-expanded'), 'true');
  assert.equal(at.document.querySelector('#' + at.field.getAttribute('aria-controls')).getAttribute('role'), 'listbox');
  at.press('ArrowDown');
  assert.equal(at.document.querySelector('#' + at.field.getAttribute('aria-activedescendant')).getAttribute('aria-selected'), 'true');
  at.press('ArrowDown');
  assert.equal(at.chosen(), 2);
  assert.equal(at.press('Enter').defaultPrevented, true);
  assert.equal(at.text(), 'look at @"my notes/a b.md" |');
  assert.deepEqual([at.outside, at.isOpen(), at.field.getAttribute('role'), at.field.getAttribute('aria-activedescendant')], [[], false, null, null]);
  at.press('Enter', { repeat: true });
  assert.deepEqual(at.outside, [], 'held on, it does not send either');
  at.press('Enter');
  assert.deepEqual(at.outside, ['Enter']);
});

test('Ctrl+Enter and Alt+Enter do not send past a list; Shift+Enter is a new line', async () => {
  for (const more of [{ ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
    const at = boot();
    await at.type('@a');
    at.press('Enter', more);
    assert.deepEqual([at.outside, at.field.value], [[], '@src/ ']);
  }
  const at = boot();
  await at.type('@a');
  assert.equal(at.press('Enter', { shiftKey: true }).defaultPrevented, false);
  assert.equal(at.isOpen(), false);
});

test('Tab goes into a folder and lists what is in it, also when its name has a blank', async () => {
  const at = boot();
  await at.type('see @s');
  at.press('Tab');
  await settle();
  assert.equal(at.text(), 'see @src/|');
  assert.equal(at.isOpen(), true);
  assert.equal(at.asked.at(-1).words, 'src/');
  assert.equal(at.asked.at(-1).root, '/w');
  await at.type('see @m');
  at.press('ArrowUp');
  at.press('Tab');
  await settle();
  assert.equal(at.text(), 'see @"my notes/|"');
  assert.equal(at.asked.at(-1).words, 'my notes/');
  at.press('ArrowDown');
  at.press('Enter');
  assert.equal(at.text(), 'see @src/app.js |');
});

test('Escape closes the list only, held too, and it stays closed for this word', async () => {
  const at = boot();
  await at.type('@a');
  at.press('Escape');
  at.press('Escape', { repeat: true });
  assert.deepEqual([at.outside, at.isOpen(), at.field.value], [[], false, '@a']);
  await at.type('@ap');
  assert.equal(at.isOpen(), false);
  at.press('Escape');
  assert.deepEqual(at.outside, ['Escape'], 'now it is for the dialog');
  await at.type('@ap @b');
  assert.equal(at.isOpen(), true);
});

test('a list closed with Escape stays closed for that text only, also when the field is emptied from outside', async () => {
  for (const key of ['@', '/']) {
    const at = boot();
    await at.type(`${key}a`);
    at.press('Escape');
    at.field.value = ''; // sent: the box empties the field, which tells nobody
    await at.type(key);
    assert.equal(at.isOpen(), true, key);
  }
  const at = boot();
  await at.type('@');
  at.press('Escape');
  await at.type('@"');
  assert.equal(at.isOpen(), false, 'the quotation mark belongs to the same path');
});

test('a slow answer holds up nothing: letters meanwhile are asked for together, and Enter waits for them', async () => {
  const waiting = [];
  const at = boot({ answer: () => new Promise((resolve) => waiting.push(resolve)) });
  for (const text of ['@', '@s', '@sr', '@src']) await at.type(text);
  assert.equal(at.asked.length, 1);
  assert.equal(at.note(), 'Looking…');
  at.press('Enter');
  assert.deepEqual([at.outside, at.field.value], [[], '@src']);
  waiting.shift()({ items: FILES });
  await settle();
  assert.equal(at.field.value, '@src', 'this is the answer to other letters');
  assert.deepEqual(at.asked.map((one) => [one.words, one.more]), [['', false], ['src', true]]);
  waiting.shift()({ items: [FILES[1]] });
  await settle();
  assert.equal(at.field.value, '@src/app.js ');
});

test('an answer that comes after the list was closed opens nothing', async () => {
  const waiting = [];
  const at = boot({ answer: () => new Promise((resolve) => waiting.push(resolve)) });
  await at.type('@');
  await at.type('@ ');
  waiting.shift()({ items: FILES });
  await settle();
  assert.equal(at.isOpen(), false);
});

test('without a match, a folder, or an answer it says so, and Enter is not held up', async () => {
  for (const [options, note] of [
    [{ answer: () => ({ items: [] }) }, 'No file or folder matches.'],
    [{ answer: () => ({ items: [], error: 'The folder does not answer.' }) }, 'The folder does not answer.'],
    [{ answer: () => { throw new Error('gone'); } }, 'Nothing can be listed: gone'],
    [{ folder: '', options: { why: () => 'Choose one.' } }, 'Choose one.'],
  ]) {
    const at = boot(options);
    await at.type('@zz');
    assert.equal(at.note(), note);
    at.press('Enter');
    assert.deepEqual(at.outside, ['Enter'], note);
  }
});

test('a thread that was ended for something else is asked once more', async () => {
  let calls = 0;
  const at = boot({ answer: () => (++calls === 1 ? { items: [], lost: true } : { items: FILES }) });
  await at.type('@');
  assert.equal(at.rows().length, 4);
});

test('commands are listed by their names, as text, read once for a list, and agents are none', async () => {
  const at = boot();
  await at.type('/');
  assert.deepEqual(at.rows(), ['/review | [pr] | Look <b>', '/run']);
  await at.type('/ru');
  assert.deepEqual([at.rows(), at.asked], [['/run'], ['/w']]);
  at.press('Tab');
  assert.equal(at.text(), '/run |');
  const none = boot({ options: { commands: false } });
  await none.type('/');
  assert.equal(none.isOpen(), false);
});

test('a click takes a row; a text that was put in, and the end of the focus, open nothing', async () => {
  const at = boot();
  await at.type('look @a', { inputType: 'insertFromPaste', data: null });
  await at.type('look @src', { data: 'look @src' });
  assert.equal(at.isOpen(), false);
  await at.type('look @a');
  assert.equal(at.dispatch(at.document.querySelectorAll('.cp-row')[1], { type: 'mousedown' }).defaultPrevented, true);
  at.document.querySelectorAll('.cp-row')[1].click();
  assert.equal(at.text(), 'look @src/app.js |');
  await at.type('look @a');
  at.dispatch(at.field, { type: 'blur' });
  assert.equal(at.isOpen(), false);
});

test('letters of an input method count when they are chosen', async () => {
  const at = boot();
  await at.type('@な', { isComposing: true });
  assert.equal(at.isOpen(), false);
  at.dispatch(at.field, { type: 'compositionend' });
  await settle();
  assert.equal(at.asked[0].words, 'な');
  assert.equal(at.press('Enter', { isComposing: true }).defaultPrevented, false);
  // With the list open: "ni" on the way to a sign is no name to look for.
  at.field.value = '@なni';
  at.field.setSelectionRange(4, 4);
  at.dispatch(at.field, { type: 'keyup', key: 'i', isComposing: true });
  await settle();
  assert.equal(at.asked.length, 1);
});
