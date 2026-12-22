'use strict';
// Runs code against the real search-index.js, on folders of its own. better-sqlite3 is built for
// Electron, so it runs in the Electron binary as Node, one process for a test file and a thread for
// each call; the app is not started. Rejects when the code throws; the tests assert.

const fs = require('fs');
const os = require('os');
const path = require('path');

const { createThreadHost } = require('./thread-host');

const ROOT = path.join(__dirname, '..');
const own = (file) => JSON.stringify(path.join(ROOT, file));

/**
 * What `body` returns. It may await, and it sees:
 *   index                       open, on an empty file; make(more) opens another one on the same file
 *   put(name, ...lines)         appends to the transcript "folder/id"; fileOf(name) is its path
 *   say(role, text, uuid)       one line of a transcript
 *   readAll(index)              brings it up to date, answers the paths that were read
 *   run(steps)                  what search() returns in the end
 *   find(index, query, paths, more)   a search with no title matching, to its end
 *   projects, dbPath, fs, path, zlib, isDamage, wordsOf
 */
let host = null;
async function inSearchIndex(body) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-search-'));
  try {
    const code = `
      const fs = require('fs'), path = require('path'), zlib = require('zlib');
      const { createSearchIndex, isDamage } = require(${own('search-index.js')});
      const { wordsOf } = require(${own('search-text.js')});
      const projects = ${JSON.stringify(path.join(dir, 'projects'))}, dbPath = ${JSON.stringify(path.join(dir, 'search.db'))};
      fs.mkdirSync(projects);
      const make = (more) => { const i = createSearchIndex({ dbPath, projectsDir: projects, ...more }); i.open(); return i; };
      const fileOf = (name) => path.join(projects, name + '.jsonl');
      const put = (name, ...lines) => { fs.mkdirSync(path.dirname(fileOf(name)), { recursive: true }); fs.appendFileSync(fileOf(name), lines.join('')); };
      const say = (role, text, uuid) => JSON.stringify({ type: role, uuid, message: { role, content: role === 'user' ? text : [{ type: 'text', text }] } }) + '\\n';
      const readAll = (i) => { const { changed } = i.changed(); for (const { path: p } of changed) while (!i.readSome(p, Infinity)); i.finish(); return changed.map((c) => c.path); };
      const run = (steps) => { for (;;) { const { done, value } = steps.next(); if (done) return value; } };
      const find = (i, q, paths, more) => { const words = wordsOf(q); return run(i.search({ words, paths, inTitle: words.map(() => []), ...more })); };
      const index = make();
      (async () => { ${body} })().then(
        (out) => process.stdout.write('\\nRESULT ' + JSON.stringify(out), () => process.exit(0)),
        (err) => process.stderr.write(String(err && err.stack), () => process.exit(1)));`;
    host ||= createThreadHost({ execPath: require('electron'), cwd: ROOT, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
    const r = await host.run({ code, env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir }, timeout: 60000 });
    if (r.status !== 0 || !r.stdout.includes('RESULT ')) throw new Error('in-search-index: ' + (r.stderr || 'ended without a result'));
    return JSON.parse(r.stdout.slice(r.stdout.lastIndexOf('RESULT ') + 'RESULT '.length));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

module.exports = { inSearchIndex };
