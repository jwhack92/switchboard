'use strict';
// What Node, SQLite and Git say, put in plain words (public/plain-words.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { plainWords } = require('../public/plain-words');

const RAW = /\bE[A-Z]{4,}\b|errno|Sqlite|fatal:|Error:|undefined|spawn|\d ?ms\b/;

test('a real error of the file system: the name, no code, and the whole of it kept', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "plain words it's-"));
  try {
    const missing = path.join(dir, 'a.txt');
    for (const act of [() => fs.readFileSync(missing), () => fs.renameSync(missing, `${missing}2`), () => fs.readdirSync(missing), () => fs.mkdirSync(dir), () => fs.writeFileSync(path.join(missing, 'b'), '')]) {
      let err;
      try { act(); } catch (caught) { err = caught; }
      const { text, raw } = plainWords(err);
      assert.doesNotMatch(text, RAW);
      assert.ok(!text.includes(dir), text);
      assert.equal(raw, err.message);
      assert.match(text, /^“.+”.+\.$/);
    }
    assert.equal(plainWords(`Not saved. ENOENT: no such file or directory, open '${missing}'`).text, 'Not saved. “a.txt” was not found. It may have been moved, renamed or deleted.');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('only the raw part is replaced, and what stands after it stays', () => {
  const said = plainWords("The folder is still in the list. EACCES: permission denied, open 'C:\\it's\\notes.md'.\n\nTry it again.");
  assert.match(said.text, /^The folder is still in the list\. The system does not allow this for “notes\.md”\. [^\n]+\n\nTry it again\.$/);
  const listed = plainWords("a.txt: EBUSY: resource busy or locked, copyfile 'C:\\a.txt' -> 'D:\\a.txt'\nb.txt: ENOSPC: no space left on device, write");
  assert.equal(listed.text, 'a.txt: “a.txt” is in use by another program. Close it there, then try again.\nb.txt: The disk is full. Free some space, then try again.');
});

test('what SQLite, Git, Electron and a fault in the code say', () => {
  for (const [raw, words] of [
    ["Error invoking remote method 'toggle-star': SqliteError: database is locked", /in use by another program/],
    ['database or disk is full', /disk is full/],
    ['attempt to write a readonly database', /read but not changed/],
    ['SqliteError: UNIQUE constraint failed: sessions.id', /went wrong in Switchboard/],
    ['spawn git ENOENT', /Git was not found/],
    ['git status timed out after 20000ms', /longer than 20 seconds/],
    ['git diff produced more than 4194304 bytes of output', /Run it in a terminal/],
    ["fatal: Unable to create '/w/.git/index.lock': File exists.\n\nAnother git process seems to be running", /Another Git command/],
    ["fatal: 'main' is already checked out at '/w/it's here'", /“main” is checked out already, in \/w\/it's here\./],
    ["Preparing worktree (checking out 'x')\nfatal: 'x' is already used by worktree at 'C:/w/x'", /^The branch “x”/],
    ["TypeError: Cannot read properties of undefined (reading 'id')", /went wrong in Switchboard/],
    ["Error invoking remote method 'x': reply was never sent", /went wrong in Switchboard/],
  ]) {
    const said = plainWords(raw);
    assert.match(said.text, words, raw);
    assert.doesNotMatch(said.text, RAW, raw);
    assert.ok(raw.endsWith(said.raw) && said.raw, raw);
  }
});

test('a text in plain words stays as it is', () => {
  for (const text of ['', 'It is in use.', 'Delete the session “database is lockedness”?', 'Delete “ENOENT: notes”?', 'The folder C:\\work\\fatal does not exist.', '“git status” in a terminal lists them.']) assert.deepEqual(plainWords(text), { text, raw: '' });
  assert.deepEqual(plainWords(null), { text: '', raw: '' });
  assert.deepEqual(plainWords(new Error("Error invoking remote method 'move-session': Error: could not create a window")), { text: 'could not create a window', raw: '' });
});
