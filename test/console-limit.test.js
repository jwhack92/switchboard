'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { consoleLimitReason, keepFirstOutput } = require('../console-limit');
const launchPlan = require('../launch-plan');
const { releasePty } = require('../pty-close');

const BASH = 'C:\\Program Files\\Git\\bin\\bash.exe';
const ended = (chunks, startedBy = { file: BASH, reason: 'terminal' }) => {
  const session = { startedBy, outputBuffer: [], outputBufferSize: 0 };
  for (const data of chunks) {
    keepFirstOutput(session, data);
    session.outputBufferSize += data.length;
  }
  return session;
};
// As it came through the console of Windows 10 at 160 columns.
const SAID = ['\x1b[?25l\x1b[2J\x1b[m\x1b[H\x1b]0;C:\\Program Files\\Git\\bin\\bash.exe\x07\x1b[?25h',
  '      0 [main] bash 19312 C:\\Program Files\\Git\\bin\\..\\usr\\bin\\bash.exe: *** fatal error - console device allocation failure - too many consoles in use, max cons\r\noles is 32\r\n'];
// What dumpstack() of the runtime (exceptions.cc) may print after it: 32 frames, and since 3.5 the modules.
const STACK = ['Stack trace:\r\nFrame         Function      Args\r\n',
  ...Array(32).fill('0007FFFFCD30  00021006021E (000210253867, 000210230C26, 000000000000, 0007FFFFB78) msys-2.0.dll+0x2021E\r\n'),
  'End of stack trace (more stack frames may be present)\r\nLoaded modules:\r\n', ...Array(20).fill('7FFB1F2B0000 SOMEMODULE.dll\r\n')];

const FULL = 'Git Bash has no console left. It allows only 32 at a time on the whole computer, for all programs together, and all of them are in use. '
  + 'Close a session or terminal that runs in Git Bash, or another Git Bash window, then try again.';

test('a bash that got no console any more: the reason in plain words, and what helps', () => {
  assert.equal(consoleLimitReason(ended(SAID), 256), FULL + ' Or choose PowerShell as the shell in the settings: it has no such limit.');
});

test('what helps depends on why the session went through Git Bash', () => {
  const helps = (startedBy) => consoleLimitReason(ended(SAID, startedBy), 256).slice(FULL.length);
  // Windows PowerShell does not: a pre-launch command goes through Git Bash with it too (launch-plan.js).
  for (const reason of ['pre-launch', 'ps51']) assert.match(helps({ file: BASH, reason }), /pre-launch command.*choose PowerShell 7 or Command Prompt as the shell in the settings/);
  assert.match(helps({ file: BASH, reason: 'cmd-shim' }), /installed as claude\.cmd/);
  assert.doesNotMatch(helps({ file: BASH, reason: 'cmd-shim' }), /PowerShell/);
  assert.equal(helps({ file: 'C:\\pwsh\\pwsh.exe', reason: 'pre-launch' }), '', 'a bash that the pre-launch command itself starts');
  assert.match(consoleLimitReason(ended(SAID, { file: 'C:\\msys64\\usr\\bin\\bash.exe', reason: 'terminal' }), 1), /^MSYS2 has no console left\. .* another MSYS2 window/);
});

test('the reasons and the advice are those of launch-plan.js', () => {
  const bash = { bash: BASH };
  const plan = (claude, profile, preLaunchCmd) => {
    const there = ['C:\\bin\\' + claude];
    const only = { existsSync: (p) => there.includes(p), lstatSync: () => undefined, readFileSync: () => '' };
    const { file, reason } = launchPlan.planLaunch({ platform: 'win32', fs: only, gitBash: bash, binary: 'claude', args: ['x'], preLaunchCmd, profile, env: { Path: 'C:\\bin' } });
    return [file, reason];
  };
  const ps51 = { id: 'powershell', path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' };
  const pwsh = { id: 'pwsh', path: 'C:\\pwsh\\pwsh.exe' };
  const cmd = { id: 'cmd', path: 'C:\\Windows\\System32\\cmd.exe' };
  assert.deepEqual(plan('claude.exe', { id: 'auto', path: pwsh.path }, 'wrap --'), [BASH, 'pre-launch']);
  assert.deepEqual(plan('claude.exe', ps51, 'wrap --'), [BASH, 'ps51']);
  assert.equal(plan('claude.exe', pwsh, 'wrap --')[0], pwsh.path);
  assert.equal(plan('claude.exe', cmd, 'wrap --')[0], cmd.path);
  for (const profile of [ps51, pwsh, cmd]) assert.deepEqual(plan('claude.cmd', profile, ''), [BASH, 'cmd-shim'], 'no shell of the settings helps there');
});

test('newer versions: 64 consoles, a stack trace and the modules behind the line', () => {
  const newer = SAID.map((text) => text.replace('is 32', 'is 64'));
  assert.match(consoleLimitReason(ended([...newer, ...STACK]), 256), /allows only 64 at a time/);
  // The number is followed at once by the next line of the runtime.
  assert.match(consoleLimitReason(ended([SAID[0], SAID[1] + '    324 [main] bash 19312 more\r\n']), 1), /only 32 at a time/);
  assert.match(consoleLimitReason(ended(SAID.map((text) => text.replace('is 32', 'is many'))), 1), /allows only a certain number at a time/);
});

test('any other end keeps what it printed', () => {
  assert.equal(consoleLimitReason(ended(SAID), 0), null);
  assert.equal(consoleLimitReason(ended(['claude: command not found\r\n']), 127), null);
  assert.equal(consoleLimitReason(ended([]), 1), null);
  assert.equal(consoleLimitReason({ outputBuffer: [], outputBufferSize: 0 }, 1), null, 'it printed nothing at all');
  assert.equal(consoleLimitReason(ended([...SAID, 'x'.repeat(20000)]), 1), null, 'it went on after that');
  assert.equal(consoleLimitReason(ended(['PS C:\\work> bash\r\n', ...SAID, 'PS C:\\work> exit 1\r\n']), 1), null, 'a terminal that worked, and in it a bash that did not');
  assert.equal(consoleLimitReason(ended([SAID[1].replace(/console device.*/s, "couldn't create signal pipe, Win32 error 5\r\n")]), 256), null);
});

test('of the first output no more is kept than is looked at', () => {
  const session = ended(Array(5000).fill('0123456789'));
  assert.ok(session.firstOutput.length < 5000);
});

test('through a real console, 120 columns wide: a stand-in that prints the same and ends the same way', { skip: process.platform !== 'win32' }, async (t) => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sb console-'));
  t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'stand-in.js');
  fs.writeFileSync(file, `require('fs').writeSync(2, ${JSON.stringify(SAID[1].replace('cons\r\noles', 'consoles') + STACK.join(''))});\nprocess.exit(256);\n`);
  const term = require('node-pty').spawn(process.execPath, [file], { cols: 120, rows: 30, cwd: folder });
  const chunks = [];
  term.onData((data) => chunks.push(data));
  const { exitCode } = await new Promise((resolve) => term.onExit(resolve));
  releasePty(term); // node-pty holds this process open until then
  assert.equal(exitCode, 256);
  assert.equal(consoleLimitReason(ended(chunks), exitCode)?.startsWith(FULL), true, JSON.stringify(chunks.join('').slice(0, 600)));
});
