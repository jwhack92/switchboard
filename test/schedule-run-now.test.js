// run-schedule-now starts a headless run from a schedule-*.md file. The file's
// settings block names what the run may do, so a block that cannot be read
// must not turn into a run with every tool allowed.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

// Both modules build their paths from the home folder while they load, and a
// run writes a transcript there. Never the real one.
const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-run-now-'));
process.env.HOME = HOME;
process.env.USERPROFILE = HOME;
test.after(() => fs.rmSync(HOME, { recursive: true, force: true }));

const handlers = new Map();
const realLoad = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'electron') return { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } };
  return realLoad.call(this, name, ...rest);
};
const runs = [];
require('../schedule-ipc').init({ info() {}, warn() {}, error() {} }, (args) => runs.push(args));
Module._load = realLoad;
const { parseFrontmatter } = require('../schedule-runner');

const LF = [
  '---', 'name: Report', 'cron: 0 9 * * *', 'cli:',
  '  permission-mode: plan', '  allowed-tools: Read,Glob', '  max-budget-usd: 1',
  '---', '', 'Write the report.', 'Keep it short.', '',
].join('\n');

let count = 0;
function runNow(content) {
  const dir = path.join(HOME, 'project', '.claude', 'commands');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `schedule-t${count++}.md`);
  fs.writeFileSync(file, content);
  runs.length = 0;
  const result = handlers.get('run-schedule-now')(null, file);
  return { result, args: runs[0] && runs[0].filter(arg => arg !== result.sessionId) };
}

test('line endings and a byte order mark do not change what a schedule file says', () => {
  const expected = parseFrontmatter(LF);
  assert.deepEqual(expected.meta.cli, { 'permission-mode': 'plan', 'allowed-tools': 'Read,Glob', 'max-budget-usd': '1' });
  const { args } = runNow(LF);
  assert.deepEqual(args, ['--resume', '-p', 'Run the scheduled task', '--permission-mode', 'plan',
    '--max-budget-usd', '1', '--allowedTools', 'Read,Glob']);
  for (const [name, content] of Object.entries({
    CRLF: LF.replace(/\n/g, '\r\n'),
    'BOM and LF': '\uFEFF' + LF,
    'BOM and CRLF': '\uFEFF' + LF.replace(/\n/g, '\r\n'),
    'spaces after the dashes': LF.replace(/---\n/g, '---  \n'),
  })) {
    assert.deepEqual(parseFrontmatter(content), expected, name);
    assert.deepEqual(runNow(content).args, args, name);
  }
});

test('a settings block that cannot be read stops the run', () => {
  for (const [name, content] of Object.entries({
    'never closed': LF.replace('---\n\nWrite', '\nWrite'),
    'never closed, CRLF': LF.replace('---\n\nWrite', '\nWrite').replace(/\n/g, '\r\n'),
    'after a blank line': '\n' + LF,
    'cli on one line': LF.replace(/cli:\n[\s\S]*?\n---/, 'cli: { permission-mode: plan }\n---'),
    'UTF-16': Buffer.from('\uFEFF' + LF, 'utf16le'),
  })) {
    const { result, args } = runNow(content);
    assert.equal(result.ok, false, name);
    assert.match(result.error, /settings/, name);
    assert.equal(args, undefined, name);
  }
});

test('a file without a settings block still runs', () => {
  const { result, args } = runNow('Tidy the docs folder.\n\n---\n\nThen stop.\n');
  assert.equal(result.ok, true);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
});
