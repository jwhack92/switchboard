'use strict';
// Links in a terminal: which files main takes them for, and when a click counts.

const test = require('node:test');
const assert = require('node:assert/strict');
const { Terminal } = require('@xterm/xterm');
const { parseTerminalFileReference } = require('../terminal-file-links');
const { createFileLinkProvider } = require('../public/terminal-links');

const files = (reference, options) => parseTerminalFileReference(reference, { hostname: 'Harbor-PC', home: '/home/x', ...options }).map((t) => t.filePath);

test('a file link with the name of this computer is a local file, one with another name is not', () => {
  const linux = { platform: 'linux' };
  assert.deepEqual(files('file://harbor-pc/tmp/a%20b.txt', linux), ['/tmp/a b.txt']);
  assert.deepEqual(files('file://Harbor-PC/tmp/a.txt', linux), ['/tmp/a.txt']);
  assert.deepEqual(files('file://localhost/tmp/a.txt', linux), ['/tmp/a.txt']);
  assert.deepEqual(files('file:///tmp/a.txt', linux), ['/tmp/a.txt']);
  const windows = { platform: 'win32' };
  assert.deepEqual(files('file://harbor-pc/C:/work/a.txt', windows), ['C:\\work\\a.txt']);
  for (const options of [linux, windows]) {
    assert.deepEqual(files('file://other/share/a.txt', options), []);
    assert.deepEqual(files('file://harbor-pc//other/share/a.txt', options), [], 'nothing on the network');
    assert.deepEqual(files('file://harbor-pc:80/tmp/a.txt', options), []);
  }
});

test('dragging over a part of a path selects it and opens nothing, a click opens it', async () => {
  const terminal = new Terminal({ cols: 40, rows: 5, allowProposedApi: true });
  await new Promise((done) => terminal.write('see /tmp/note.txt', done));
  let selected = true;
  terminal.hasSelection = () => selected;
  const opened = [];
  const provider = createFileLinkProvider(terminal, {
    getSession: () => ({ sessionId: 's' }), resolve: async (refs) => refs.map((filePath) => ({ filePath })),
    openFile: (id, file) => opened.push([id, file]),
  });
  const [link] = await new Promise((done) => provider.provideLinks(1, done));
  link.activate();
  assert.deepEqual(opened, []);
  selected = false;
  link.activate();
  assert.deepEqual(opened, [['s', '/tmp/note.txt']]);
});
