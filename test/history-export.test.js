'use strict';
// history-export.js: a conversation as one Markdown file.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeHistoryExport, exportFileName, registerHistoryExport } = require('../history-export');

const at = (minute) => new Date(2026, 0, 5, 9, minute).toISOString();
const user = (uuid, minute, content, more) => ({ type: 'user', uuid, timestamp: at(minute), message: { role: 'user', content }, ...more });
const claude = (uuid, minute, ...content) => ({ type: 'assistant', uuid, timestamp: at(minute), message: { role: 'assistant', content } });
const ENTRIES = [
  { type: 'custom-title', customTitle: 'x' },
  user('u1', 0, 'Look at **this**\u2028please'),
  claude('a1', 1, { type: 'thinking', thinking: 'hm', signature: 's' }),
  claude('a2', 1, { type: 'text', text: 'I look.\n\n```js\nlet a;' }),
  claude('a3', 2, { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat a.md' } }),
  user('r1', 3, [{ type: 'tool_result', tool_use_id: 't1', content: '# A\n```\ncode\n```\n' }]),
  user('m1', 3, 'for the model', { isMeta: true }),
  claude('a4', 4, { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: 'b' } }),
  user('r2', 5, [{ type: 'tool_result', tool_use_id: 't2', content: [{ type: 'image', source: { data: 'AAAA' } }] }]),
  user('u2', 6, 'Thanks'),
];

function folder(t, entries = ENTRIES) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'history-export-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const source = path.join(dir, 'source.jsonl');
  fs.writeFileSync(source, entries.map((e) => JSON.stringify(e)).join('\n') + '\n{"half":');
  return { dir, source, target: path.join(dir, 'out.md') };
}
const HEAD = '# Look here\n\nSession `s1`\n';
const options = (more) => ({ title: 'Look\nhere', sessionId: 's1', tools: true, only: null, ...more });

test('the whole conversation, in order', async (t) => {
  const { source, target } = folder(t);
  assert.deepEqual(await writeHistoryExport(source, target, options()), { messages: 8 });
  assert.equal(fs.readFileSync(target, 'utf8'), `${HEAD}
## User \u00b7 2026-01-05 09:00

Look at **this**\u2028please

## Claude \u00b7 2026-01-05 09:01

Thinking:

\`\`\`
hm
\`\`\`

I look.

\`\`\`js
let a;
\`\`\`

**Bash**

\`\`\`sh
cat a.md
\`\`\`

Result of Bash:

\`\`\`\`
# A
\`\`\`
code
\`\`\`
\`\`\`\`

**Read**

\`\`\`json
{
  "file_path": "b"
}
\`\`\`

Result of Read:

\`\`\`
[Image]
\`\`\`

## User \u00b7 2026-01-05 09:06

Thanks
`);
});

test('without tool calls only what was said', async (t) => {
  const { source, target } = folder(t);
  await writeHistoryExport(source, target, options({ tools: false }));
  const text = fs.readFileSync(target, 'utf8');
  assert.deepEqual(text.match(/^## \w+/gm), ['## User', '## Claude', '## User']);
  assert.ok(!/Bash|Result|Thinking|\[Image\]/.test(text), text);
});

test('of a selection the chosen messages, a tool call with its result', async (t) => {
  const { source, target } = folder(t);
  await writeHistoryExport(source, target, options({ only: new Set(['a3', 'u2']) }));
  const text = fs.readFileSync(target, 'utf8');
  assert.ok(text.includes('Result of Bash') && text.includes('Thanks'));
  assert.ok(!/I look|Read|this/.test(text), text);
});

test('with the earlier parts of the work, in order, one Markdown file', async (t) => {
  const { dir, source, target } = folder(t);
  const first = path.join(dir, 'first.jsonl');
  fs.writeFileSync(first, JSON.stringify(user('p1', 0, 'The first part')) + '\n');
  assert.deepEqual(await writeHistoryExport([first, source], target, options({ only: new Set(['p1', 'u2']) })), { messages: 2 });
  assert.match(fs.readFileSync(target, 'utf8'), /The first part[^]*Thanks/);
});

test('a line longer than a chunk, and letters cut in two by one', async (t) => {
  const long = '\u00e9\u20ac'.repeat(200000);
  const { source, target } = folder(t, [user('u1', 0, 'x' + long), user('u2', 1, 'end')]);
  await writeHistoryExport(source, target, options());
  const text = fs.readFileSync(target, 'utf8');
  assert.ok(text.includes('x' + long) && text.endsWith('end\n'));
});

test('one that fails leaves the old file and nothing else', async (t) => {
  const { dir, target } = folder(t);
  fs.writeFileSync(target, 'old');
  await assert.rejects(writeHistoryExport(path.join(dir, 'none.jsonl'), target, options()));
  assert.equal(fs.readFileSync(target, 'utf8'), 'old');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['out.md', 'source.jsonl']);
});

test('a file name every system takes', () => {
  const cases = { 'Fix: a/b\\c?': 'Fix a b c.md', '': 'conversation.md', '...': 'conversation.md', con: 'conversation con.md', '../../x': 'x.md', ['a'.repeat(200)]: `${'a'.repeat(80)}.md` };
  for (const [title, name] of Object.entries(cases)) assert.equal(exportFileName(title), name, title);
});

test('main: the user picks the place, and the page names a session and never a file', async (t) => {
  const { dir, source, target } = folder(t);
  let run, answer = { canceled: true };
  const asked = [], warned = [];
  registerHistoryExport({
    ipcMain: { handle: (_name, fn) => { run = (...args) => fn({}, ...args); } },
    dialog: { showSaveDialog: async (win, how) => { asked.push([win, how.defaultPath]); return answer; } },
    registry: { windowOf: () => 'the window' }, log: { warn: (line) => warned.push(line) },
    sourceOf: (id, key) => (id === 's1' && key === null ? source : null),
  });
  assert.deepEqual(await run('s1', { title: 'T' }), { canceled: true });
  assert.deepEqual(asked, [['the window', 'T.md']]);
  answer = { canceled: false, filePath: target };
  assert.deepEqual(await run('s1', { title: 'T', only: ['u1'] }), { messages: 1, name: 'out.md' });
  assert.ok((await run('s1', { agentKey: '../x' })).error);
  assert.ok((await run({ path: source })).error);
  assert.equal(asked.length, 2, 'nobody is asked for a place when there is nothing to save');
  answer = { filePath: source };
  assert.match((await run('s1', {})).error, /ends in \.md/);
  answer = { filePath: path.join(dir, 'no', 'x.md') };
  assert.ok((await run('s1', {})).error);
  assert.equal(warned.length, 1);
});

test('a file that a program holds for a moment is replaced all the same', async (t) => {
  const { dir, source, target } = folder(t);
  fs.writeFileSync(target, 'old');
  const { rename } = fs.promises;
  let refused = 2;
  t.mock.method(fs.promises, 'rename', async (...args) => {
    if (refused-- > 0) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
    return rename(...args);
  });
  await writeHistoryExport(source, target, options());
  assert.match(fs.readFileSync(target, 'utf8'), /^# Look here/);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['out.md', 'source.jsonl']);
});
