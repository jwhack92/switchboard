'use strict';
// What a click reaches in some 150 lines as Claude and other programs write them
// (test-support/reference-lines.js): a real xterm buffer, the shipped link
// provider, and the real look-up on folders on the disk.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const { Terminal } = require('@xterm/xterm');
const { createFileLinkProvider } = require('../public/terminal-links');
const { resolveFileReferences } = require('../terminal-file-links');
const { createSessionFolders } = require('../session-folders');
const { createNameIndex } = require('../workers/index-file-names');
const { LINES, makeFolders } = require('../test-support/reference-lines');

const PATIENCE = 30000; // a busy computer may take its time; none of this is about speed
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-lines-')));
makeFolders(work);
test.after(() => fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const names = createNameIndex({ limits: { ms: PATIENCE } });
const folders = createSessionFolders({ projectsDir: path.join(work, 'none'), plansDir: path.join(work, 'none'), home: work, deadlineMs: PATIENCE });
const resolve = async (references) => resolveFileReferences(references, {
  ...await folders.forContext({ cwd: path.join(work, 'harbor') }), home: work, deadlineMs: PATIENCE,
  names: { lookup: (roots, name, options) => names.lookup({ roots, name, ...options }) },
});

const short = (file) => path.relative(work, file).split(path.sep).join('/');
const sayTarget = ({ filePath, directory, line, endLine }) =>
  `${directory ? 'folder:' : ''}${short(filePath)}${line ? `:${line}` : ''}${endLine ? `-${endLine}` : ''}`;

/** What a click on each link of the rows reaches, in their order. `text` is written as it is. */
async function clicksIn(t, text, { cols = 220 } = {}) {
  const terminal = new Terminal({ cols, rows: 12, allowProposedApi: true });
  t.after(() => terminal.dispose());
  await new Promise((done) => terminal.write(text, done));
  const reached = [];
  const provider = createFileLinkProvider(terminal, {
    getSession: () => ({ sessionId: 's' }), resolve,
    openFile: (_id, _file, target) => reached.push(sayTarget(target)),
    chooseFile: (_event, answer) => reached.push(`${answer.worktrees ? 'tree' : answer.beside ? 'beside' : 'ask'} ${answer.choices.length}`),
  });
  t.after(() => provider.dispose());
  const rows = [];
  for (let y = 1; y <= terminal.buffer.active.cursorY + 1; y++) {
    const links = await new Promise((done) => provider.provideLinks(y, done));
    reached.length = 0;
    for (const link of links.sort((a, b) => a.range.start.x - b.range.start.x)) await link.activate({});
    rows.push([...reached]);
  }
  return rows;
}

for (const kind of new Set(LINES.map(([one]) => one))) {
  test(`references of the kind "${kind}" reach their files`, async (t) => {
    const url = pathToFileURL(work).href;
    const wrong = [];
    for (const [, line, targets] of LINES.filter(([one]) => one === kind)) {
      const text = line.replaceAll('{work}', work).replaceAll('{url}', url);
      const [reached] = await clicksIn(t, text);
      if (JSON.stringify(reached) !== JSON.stringify(targets)) wrong.push({ line, reached, targets });
    }
    assert.deepEqual(wrong, []);
  });
}

// Claude Code breaks its text itself: the next row is a new line with an indent.
const cutAt = (text, width, indent = '  ') => {
  const rows = [text.slice(0, width)];
  for (let at = width; at < text.length; at += width - indent.length) rows.push(indent + text.slice(at, at + width - indent.length));
  return rows;
};
const LONG = 'docs/architecture/decision-record-for-the-long-names-of-files.md';

test('a path that a program cut at the edge of the window is one link in each of its rows', async (t) => {
  const target = `harbor/${LONG}:12`;
  for (const [cols, text, rows] of [
    [60, `  The decision is in ${LONG}:12 now.`, 2],
    [34, `● ${LONG}:12`, 3],
  ]) {
    for (const width of [cols, cols - 2, cols - 4]) {
      const cut = cutAt(text, width);
      const reached = await clicksIn(t, cut.join('\r\n'), { cols });
      assert.equal(cut.length, rows);
      assert.deepEqual(reached, cut.map(() => [target]), `${cols} columns, cut at ${width}`);
    }
  }
  const framed = cutAt(`see ${LONG}:12`, 40, '').map((part) => `\u2502 ${part.padEnd(40)} \u2502`);
  assert.deepEqual(await clicksIn(t, framed.join('\r\n'), { cols: 44 }), framed.map(() => [target]), 'in a frame');
});

test('two rows that only stand below each other stay two', async (t) => {
  assert.deepEqual(await clicksIn(t, 'the first one is in src/app.js\r\nmain.js is the second', { cols: 32 }),
    [['harbor/src/app.js'], ['harbor/main.js']]);
  assert.deepEqual(await clicksIn(t, 'src/app\r\n.js', { cols: 60 }), [[], []], 'far from the edge nothing was cut');
});

test('a command that goes on in the next line, with its backslash in the last column', async (t) => {
  const text = 'cat docs/plan.md \\';
  assert.deepEqual(await clicksIn(t, text, { cols: text.length }), [['harbor/docs/plan.md']]);
});
