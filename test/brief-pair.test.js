'use strict';
// CLAUDE.md and AGENTS.md of a project (projects.js saveBrief): a save goes to
// both while they say the same, and never over text that only one of them has.
// Real files, a fake db.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const projects = require('../projects');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-brief-pair-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

async function project(own = 'Text\n') {
  const root = fs.mkdtempSync(path.join(dir, 'proj-'));
  projects.init({ db: { getProject: () => ({ id: 'p', name: 'P', root }), listProjectFolders: () => [] }, log: {} });
  const at = (name) => path.join(root, name);
  const read = (name) => fs.readFileSync(at(name), 'utf8');
  for (const name of ['CLAUDE.md', 'AGENTS.md']) fs.writeFileSync(at(name), own);
  // Twice: the second one takes out the blank line the first put after the block.
  await projects.syncProjectBrief('p');
  await projects.syncProjectBrief('p');
  return {
    at, read,
    add: (name, text) => fs.appendFileSync(at(name), text),
    /** Open the file, change it, save it. */
    save: (file, change) => projects.saveBrief('p', change(read(file)), { file, base: read(file) }),
  };
}
const typo = (text) => text.replace('Text', 'Better text');

for (const [open, other] of [['AGENTS.md', 'CLAUDE.md'], ['CLAUDE.md', 'AGENTS.md']]) {
  test(`${open} saved: what only ${other} has stays there, and the answer says so`, async () => {
    const p = await project();
    p.add(other, 'learned: run the tests with X\n');
    const before = p.read(other);
    const answer = await p.save(open, typo);
    assert.equal(answer.ok, true);
    assert.equal(p.read(other), before);
    assert.match(p.read(open), /Better text/);
    assert.match(answer.note, new RegExp(other.replace('.', '\\.')));
  });

  test(`${open} saved: ${other} follows when it says the same`, async () => {
    const p = await project();
    const answer = await p.save(open, typo);
    assert.equal(answer.note, undefined);
    assert.equal(p.read(other), p.read(open));
    assert.match(p.read(other), /Better text/);
  });
}

test('what differs only in the managed block, in line ends or around the block is the same text', async () => {
  const p = await project('Text\nmore\n');
  fs.writeFileSync(p.at('CLAUDE.md'), p.read('CLAUDE.md').replace('## Working rules', '## Old rules').replace(/\n/g, '\r\n'));
  assert.equal((await p.save('AGENTS.md', typo)).note, undefined);
  assert.match(p.read('CLAUDE.md'), /## Working rules[^]*Better text\r\nmore\r\n$/);

  fs.writeFileSync(p.at('CLAUDE.md'), 'Better text\nmore\n');
  assert.equal((await p.save('AGENTS.md', (t) => t.replace('Better', 'Best'))).note, undefined);
  assert.match(p.read('CLAUDE.md'), /Best text\nmore\n$/);
});

test('the same text typed into the other file joins them again', async () => {
  const p = await project();
  p.add('CLAUDE.md', 'learned\n');
  const answer = await p.save('AGENTS.md', () => p.read('CLAUDE.md'));
  assert.equal(answer.note, undefined);
  assert.equal(p.read('AGENTS.md'), p.read('CLAUDE.md'));
  await p.save('AGENTS.md', typo);
  assert.match(p.read('CLAUDE.md'), /Better text\nlearned\n$/);
});

test('a missing second file is made, as before', async () => {
  const p = await project();
  fs.rmSync(p.at('CLAUDE.md'));
  assert.equal((await p.save('AGENTS.md', typo)).note, undefined);
  assert.equal(p.read('CLAUDE.md'), p.read('AGENTS.md'));
});
