'use strict';
// public/history-text.js: what is copied from the message history, what counts
// as written by the user, and what is said about a step.

const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../public/history-text');

test('a code block is copied without its prompt and its line numbers', () => {
  const cases = [
    ['plain code stays', 'const a = 1;\n', {}, 'const a = 1;'],
    ['a prompt goes, the output stays', '$ npm test\nok 1\n$ ls\n', { lang: 'bash' }, 'npm test\nok 1\nls'],
    ['with a user and a folder', 'me@host:~/work$ ls -la', { lang: 'console' }, 'ls -la'],
    ['with a virtual environment', '(venv) $ pip list', {}, 'pip list'],
    ['PowerShell', 'PS C:\\work> dir\nPS C:\\work> cd ..', { lang: 'powershell' }, 'dir\ncd ..'],
    ['cmd', 'C:\\work>dir', {}, 'dir'],
    ['a dollar in another language is code', '$ (1)', { lang: 'js' }, '$ (1)'],
    ['a dollar further down is code', 'echo a\n$ b', { lang: 'sh' }, 'echo a\n$ b'],
    ['a comment is no prompt', '# install\nnpm ci', { lang: 'sh' }, '# install\nnpm ci'],
    ['numbers with an arrow', '     9\u2192a\n    10\u2192\n    11\u2192  b', {}, 'a\n\n  b'],
    ['numbers with a bar', ' 1 | a\n 2 |\n 3 |   b', { lang: 'js' }, 'a\n\n  b'],
    ['numbers that do not follow each other are data', '1 | a\n5 | b', {}, '1 | a\n5 | b'],
    ['a column of numbers is data', '1\ta\n2\tb', {}, '1\ta\n2\tb'],
    ['and it is numbering in what Read answered', '1\ta\n2\tb', { read: true }, 'a\nb'],
    ['the reminder below a file is not in the file', '1\u2192a\n2\u2192b\n\n<system-reminder>\nmind\n</system-reminder>\n', { read: true }, 'a\nb'],
    ['another end stays', '1\u2192a\nFile is longer', { read: true }, 'a\nFile is longer'],
    ['Windows line ends', '$ a\r\n$ b\r\n', {}, 'a\nb'],
  ];
  for (const [name, text, how, wanted] of cases) assert.equal(T.historyCodeText(text, how), wanted, name);
});

test('the size of a result, and when it is long', () => {
  const size = (text) => T.historySize(text).label;
  assert.equal(size('a'), '1 line, 1 character');
  assert.equal(size('a\nb\n'), '2 lines, 4 characters');
  assert.equal(size('x'.repeat(18000)), '1 line, 18 KB');
  assert.equal(size('x\n'.repeat(1.2e6)), '1,200,000 lines, 2.4 MB');
  const long = (text) => T.historyIsLong(T.historySize(text), text);
  assert.deepEqual([long('a\n'.repeat(11)), long('a\n'.repeat(12)), long('a'.repeat(1501))], [false, true, true]);
});

test('what the user typed, and not what a program put in their name', () => {
  const user = (content, more) => ({ type: 'user', message: { role: 'user', content }, ...more });
  const text = (t) => [{ type: 'text', text: t }];
  const cases = [
    [user('Hello'), 'Hello'],
    [user(text('Hello\n<system-reminder>be brief</system-reminder>')), 'Hello'],
    [user(text('<system-reminder>only this</system-reminder>')), ''],
    [user('<ide_opened_file>a.js</ide_opened_file>Look at it'), 'Look at it'],
    [user('<command-message>review</command-message>\n<command-name>/review</command-name>\n<command-args>12</command-args>'), '/review 12'],
    [user('<command-name>/clear</command-name>'), '/clear'],
    [user('<local-command-stdout>done</local-command-stdout>'), ''],
    [user('<task-notification>x</task-notification>'), ''],
    [user('[Request interrupted by user]'), ''],
    [user('<bash-input>ls</bash-input>'), '! ls'],
    [{ type: 'local-command', _localCmd: { cmd: 'ls', output: '' } }, '! ls'],
    [user('note', { isMeta: true }), ''],
    [user('summary', { isCompactSummary: true }), ''],
    [user([{ type: 'tool_result', tool_use_id: 'a', content: 'x' }]), ''],
    [user([{ type: 'image', source: {} }]), '[Image]'],
    [user([null, 'x']), ''],
    [{ type: 'assistant', message: { content: text('Hi') } }, ''],
    [{ type: 'message', role: 'user', content: 'old form' }, 'old form'],
  ];
  for (const [entry, wanted] of cases) assert.equal(T.historyTyped(entry), wanted, JSON.stringify(entry));
});

test('the Markdown of a message is its texts, without thinking and tools', () => {
  const content = [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: '# A\n' }, { type: 'tool_use', name: 'Bash' }, { type: 'text', text: '**b**' }];
  assert.equal(T.historyMarkdownOf({ type: 'assistant', message: { content } }), '# A\n\n**b**');
});

test('how long a step took and its tokens, only as far as they are known', () => {
  const say = (from, to, usage) => T.historyStepText({ from, to, usage });
  assert.equal(say(0, 12400), 'Took 12 s');
  assert.equal(say(0, 400), 'Took less than a second');
  assert.equal(say(0, 3400), 'Took 3.4 s');
  assert.equal(say(0, 61000), 'Took 1 min 1 s');
  assert.equal(say(0, 7500000), 'Took 2 h 5 min');
  assert.equal(say(5, 1), '', 'a clock that went back says nothing');
  assert.equal(say(NaN, 1), '');
  assert.equal(say(undefined, undefined, { input_tokens: 5, cache_read_input_tokens: 2000, cache_creation_input_tokens: 95, output_tokens: 1234 }),
    '1,234 tokens out, 2,100 in (2,000 cached)');
  assert.equal(say(0, 1000, { output_tokens: 'many' }), 'Took 1.0 s');
});

// A few nodes with what the walk looks at.
function el(tagName, className, ...kids) {
  const node = { nodeType: 1, tagName, className, style: {}, childNodes: [], parentNode: null };
  for (const kid of kids) {
    const child = typeof kid === 'string' ? { nodeType: 3, data: kid } : kid;
    child.parentNode = node;
    child.previousElementSibling = node.children?.at(-1) || null;
    node.childNodes.push(child);
    node.children = node.childNodes.filter((c) => c.nodeType === 1);
  }
  return node;
}

test('a selection is copied as it reads, without times, buttons and what is folded away', () => {
  const hidden = el('PRE', 'jsonl-tool-body', 'secret thought');
  hidden.style.display = 'none';
  const message = el('DIV', 'jsonl-entry',
    el('SPAN', 'jsonl-ts jsonl-ts-msg', '12:00'), el('BUTTON', 'jsonl-copy'),
    el('DIV', 'jsonl-thinking', el('BUTTON', 'jsonl-toggle', 'Thinking'), hidden),
    el('DIV', 'jsonl-text',
      el('P', '', 'One\u00a0', el('STRONG', '', 'bold'), ' word.'), '\n',
      el('UL', '', '\n', el('LI', '', 'a', el('OL', '', el('LI', '', 'x'), el('LI', '', 'y'))), '\n', el('LI', '', el('P', '', 'b'))), '\n',
      el('DIV', 'code-block', el('DIV', 'code-block-head', el('BUTTON', 'jsonl-run', 'Put at the prompt')), el('PRE', '', el('CODE', '', 'if (a) {\n  b();\n}\n'))),
      el('svg', { baseVal: 'icon' }, 'an icon'),
      el('TABLE', '', el('TR', '', el('TH', '', 'h1'), el('TH', '', 'h2')), el('TR', '', el('TD', '', '1'), el('TD', '', '2')))),
    el('DIV', 'jsonl-tool-result jsonl-folded', el('PRE', 'jsonl-tool-body', Array.from({ length: 20 }, (_, i) => `l${i}`).join('\n')), el('BUTTON', 'jsonl-fold-btn', '20 lines')));
  assert.equal(T.historyPlainText(message), [
    'One bold word.', '', '- a', '  1. x', '  2. y', '- b', '', 'if (a) {\n  b();\n}', '', 'h1\th2', '1\t2', '',
    'l0\nl1\nl2\nl3\nl4\nl5', '[14 more lines]'].join('\n'));
  assert.equal(T.historyPlainText(message, (n) => n.data.slice(0, 1), (n) => n !== message.childNodes[2] && n !== message.childNodes[4] && n.tagName !== 'PRE' && n.tagName !== 'TABLE'),
    'Ob \n\n- a\n  1. x\n  2. y\n- b', 'only the selected part of each text');
});

test('an icon in a selection is passed over: the class of an <svg> is no text', () => {
  const icon = el('svg', { baseVal: '' }, el('title', { baseVal: '' }, 'icon'));
  const block = el('DIV', 'code-block', el('DIV', 'code-block-head', el('BUTTON', 'code-block-copy', icon)), el('PRE', '', el('CODE', '', 'mend lamp\n')));
  assert.equal(T.historyPlainText(el('DIV', 'jsonl-entry', el('P', '', 'So:'), block)), 'So:\n\nmend lamp');
});

test('hostile text costs no more time than other text of its length', () => {
  const from = Date.now();
  T.historyTyped({ type: 'user', message: { content: '<system-reminder>'.repeat(200000) } });
  T.historyTyped({ type: 'user', message: { content: '<command-name>'.repeat(200000) } });
  T.historyCodeText('a@a'.repeat(300000), {});
  T.historyCodeText('$ ' + ' '.repeat(1e6), {});
  T.historyPlainText(el('P', '', ' '.repeat(200000) + 'x' + ' \n'.repeat(100000)));
  assert.ok(Date.now() - from < 1500, `${Date.now() - from} ms`);
});
