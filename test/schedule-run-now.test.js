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
test.after(() => fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

const handlers = new Map();
const realLoad = Module._load;
Module._load = function (name, ...rest) {
  if (name === 'electron') return { ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) } };
  return realLoad.call(this, name, ...rest);
};
const runs = [];
const ended = []; // ends the runs that were started
let refusal = null; // what runScheduleCommand of main.js answers when nothing was started
require('../schedule-ipc').init({ info() {}, warn() {}, error() {} }, (args, cwd, name, onDone) => { runs.push(args); if (refusal) onDone(); else ended.push(onDone); return refusal; });
Module._load = realLoad;
const { parseFrontmatter } = require('../schedule-runner');

const LF = [
  '---', 'name: Report', 'cron: 0 9 * * *', 'cli:',
  '  permission-mode: plan', '  allowed-tools: Read,Glob', '  max-budget-usd: 1',
  '---', '', 'Write the report.', 'Keep it short.', '',
].join('\n');

let count = 0;
async function runNow(content) {
  const dir = path.join(HOME, 'project', '.claude', 'commands');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `schedule-t${count++}.md`);
  fs.writeFileSync(file, content);
  runs.length = 0;
  const result = await handlers.get('run-schedule-now')(null, file);
  return { result, args: runs[0] && runs[0].filter(arg => arg !== result.sessionId) };
}

test('line endings and a byte order mark do not change what a schedule file says', async () => {
  const expected = parseFrontmatter(LF);
  assert.deepEqual(expected.meta.cli, { 'permission-mode': 'plan', 'allowed-tools': 'Read,Glob', 'max-budget-usd': '1' });
  const { args } = await runNow(LF);
  assert.deepEqual(args, ['--resume', '-p', 'Run the scheduled task', '--permission-mode', 'plan',
    '--max-budget-usd', '1', '--allowedTools', 'Read,Glob']);
  for (const [name, content] of Object.entries({
    CRLF: LF.replace(/\n/g, '\r\n'),
    'BOM and LF': '\uFEFF' + LF,
    'BOM and CRLF': '\uFEFF' + LF.replace(/\n/g, '\r\n'),
    'spaces after the dashes': LF.replace(/---\n/g, '---  \n'),
  })) {
    assert.deepEqual(parseFrontmatter(content), expected, name);
    assert.deepEqual((await runNow(content)).args, args, name);
  }
});

test('a settings block that cannot be read stops the run', async () => {
  for (const [name, content] of Object.entries({
    'never closed': LF.replace('---\n\nWrite', '\nWrite'),
    'never closed, CRLF': LF.replace('---\n\nWrite', '\nWrite').replace(/\n/g, '\r\n'),
    'after a blank line': '\n' + LF,
    'cli on one line': LF.replace(/cli:\n[\s\S]*?\n---/, 'cli: { permission-mode: plan }\n---'),
    'UTF-16': Buffer.from('\uFEFF' + LF, 'utf16le'),
  })) {
    const { result, args } = await runNow(content);
    assert.equal(result.ok, false, name);
    assert.match(result.error, /settings/, name);
    assert.equal(args, undefined, name);
  }
});

test('an option that would be lost stops the run', async () => {
  const block = 'cli:\n  permission-mode: plan\n  allowed-tools: Read,Glob\n  max-budget-usd: 1\n';
  assert.ok(LF.includes(block));
  const swap = (lines) => LF.replace(block, () => lines.join('\n') + '\n');
  for (const [name, content] of Object.entries({
    'a list': swap(['cli:', '  permission-mode: plan', '  allowed-tools:', '    - Read', '    - Glob']),
    'a list with a colon in it': swap(['cli:', '  allowed-tools:', '    - Bash(git:*)']),
    'a list that is not indented': swap(['cli:', '- permission-mode: plan', '- allowed-tools: Read']),
    'a list after an option': swap(['cli:', '  model: opus', '- allowed-tools: Read']),
    'options that are not indented': swap(['cli:', 'permission-mode: plan']),
    'no value': swap(['cli:', '  allowed-tools:']),
    'only a comment as value': swap(['cli:', '  allowed-tools: # Read']),
    'a value on the next line': swap(['cli:', '  allowed-tools: Read,', '    Glob']),
    'one-line form on the next line': swap(['cli:', '  { permission-mode: plan }']),
    'quoted option': swap(['cli:', '  "permission-mode": plan']),
    'quoted cli': swap(['"cli":', '  permission-mode: plan']),
    'cli in capitals': swap(['CLI:', '  permission-mode: plan']),
    'another spelling': swap(['cli:', '  allowedTools: Read']),
    'an option that does not exist': swap(['cli:', '  disallowed-tools: Bash']),
    'a comment after the opening line': LF.replace('---', '--- # settings'),
    'everything on one line': LF.replace(/^---[\s\S]*?\n---/, '--- { cli: { permission-mode: plan } }\n---'),
  })) {
    const { result, args } = await runNow(content);
    assert.equal(result.ok, false, name);
    assert.match(result.error, /settings/, name);
    assert.equal(args, undefined, name);
  }
});

test('comments, empty lines and an empty cli block lose nothing', async () => {
  const { args } = await runNow(LF);
  const commented = LF.replace('cli:\n', 'cli:\n# note: keep it small\n\n  # model: opus\n  # nothing else\n');
  assert.deepEqual((await runNow(commented)).args, args);
  const { result } = await runNow('---\nname: a\ncli:\n  # model: opus\nslug: s\ntags:\n- one\n---\nTidy up.\n');
  assert.equal(result.ok, true);
});

test('a file without a settings block still runs', async () => {
  const { result, args } = await runNow('Tidy the docs folder.\n\n---\n\nThen stop.\n');
  assert.equal(result.ok, true);
  assert.equal(args[args.indexOf('--permission-mode') + 1], 'acceptEdits');
});

test('a run that was not started is not reported as launched, and leaves no session behind', async () => {
  const transcripts = () => fs.readdirSync(path.join(HOME, '.claude', 'projects'), { recursive: true }).filter(f => f.endsWith('.jsonl')).length;
  await runNow(LF);
  const before = transcripts();
  refusal = 'claude was not found on PATH';
  const { result } = await runNow(LF);
  refusal = null;
  assert.deepEqual([result.ok, result.error], [false, 'claude was not found on PATH']);
  assert.equal(transcripts(), before);
});

test('a reason that comes a moment later is waited for: a program the system refuses', async () => {
  refusal = Promise.resolve('bash could not be started: spawn EACCES');
  const { result } = await runNow(LF);
  refusal = null;
  assert.deepEqual([result.ok, result.error], [false, 'bash could not be started: spawn EACCES']);
});

test('Run now while the same file still runs starts no second run', async () => {
  const file = path.join(HOME, 'project', '.claude', 'commands', 'schedule-twice.md');
  const other = path.join(path.dirname(file), 'schedule-other.md');
  for (const f of [file, other]) fs.writeFileSync(f, LF);
  const press = async (f) => handlers.get('run-schedule-now')(null, f);
  runs.length = ended.length = 0;
  assert.equal((await press(file)).ok, true);
  const again = await press(file);
  assert.equal(again.ok, false);
  assert.match(again.error, /Report.*still running/);
  assert.equal((await press(other)).ok, true, 'another file is another task');
  assert.equal(runs.length, 2);
  ended[0]();
  assert.equal((await press(file)).ok, true, 'once it has ended it can run again');
  refusal = 'claude was not found on PATH';
  ended.at(-1)();
  await press(file);
  refusal = null;
  assert.equal((await press(file)).ok, true, 'one that never started does not count');
});

test('a schedule file on a share that does not answer is not read, and the reason is said', async (t) => {
  t.mock.method(require('../folder-access'), 'mustAnswer', async () => { throw new Error('share cannot be reached'); });
  const read = t.mock.method(fs, 'readFileSync');
  assert.deepEqual(await handlers.get('run-schedule-now')(null, '//server/share/schedule-a.md'), { ok: false, error: 'share cannot be reached' });
  assert.equal(read.mock.callCount(), 0);
});

test('a number is not a file: Node would read what is open under it, and wait for ever at a pipe', async (t) => {
  const file = path.join(HOME, 'open.md');
  fs.writeFileSync(file, LF);
  const fd = fs.openSync(file, 'r');
  t.after(() => fs.closeSync(fd));
  const read = t.mock.method(fs, 'readFileSync');
  runs.length = 0;
  const { ok, error } = await handlers.get('run-schedule-now')(null, fd);
  assert.deepEqual([ok, error, read.mock.callCount(), runs.length], [false, 'The file of the task is not named.', 0, 0]);
});
