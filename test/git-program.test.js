// Which git is started (git-program.js, git.js): the one on PATH and never one
// that lies in the repository, and on Windows the real program behind the
// starter of Git for Windows, with the same variables.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

require('../test-support/git-here');
const git = require('../git');
const { findGit } = require('../git-program');
const { heldTimers } = require('../test-support/git-repo');

const GIT_JS = path.join(__dirname, '..', 'git.js');
const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const needsGit = { skip: !haveGit && 'git not installed' };
const onWindows = { skip: (process.platform !== 'win32' && 'Windows only') || needsGit.skip };

function tmp(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-git-program-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  return dir;
}

/** A Windows disk with only these files on it, and the folder C:\Users\me. */
function disk(...files) {
  const all = files.map(file => file.toLowerCase());
  const has = (p) => all.includes(p.toLowerCase());
  return {
    existsSync: has,
    lstatSync: () => undefined,
    statSync: (p) => { if (p.toLowerCase() !== 'c:\\users\\me') throw new Error('ENOENT'); return { isDirectory: () => true }; },
  };
}
const find = (env, ...files) => findGit({ platform: 'win32', env, fs: disk(...files) });

/** Runs a script in a node of its own, with some variables changed (undefined: gone). */
function inNode(t, script, changes = {}) {
  const dir = tmp(t);
  // A shell may have switched the search in the working folder off for this test, or colors on.
  const gone = { NODEFAULTCURRENTDIRECTORYINEXEPATH: undefined, FORCE_COLOR: undefined, ...changes };
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !(name.toUpperCase() in gone)));
  for (const [name, value] of Object.entries(gone)) if (value !== undefined) env[name] = value;
  const file = path.join(dir, 'ask.js');
  fs.writeFileSync(file, `const git = require(${JSON.stringify(GIT_JS)});\n(async () => { ${script} })().catch(err => console.log('failed', err.code, err.message));`);
  const answer = spawnSync(process.execPath, [file], { cwd: dir, env, encoding: 'utf8' });
  return answer.stdout.trim() || answer.stderr;
}

test('git is the one on PATH, not one that lies in the repository', onWindows, (t) => {
  const repo = tmp(t);
  // whoami answers "--version" with an error, git with its version.
  fs.copyFileSync(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'whoami.exe'), path.join(repo, 'git.exe'));
  assert.match(inNode(t, `console.log(await git.run(['--version'], ${JSON.stringify(repo)}));`), /^git version /);
});

test('no git on PATH is the error it always was', (t) => {
  const PATH = tmp(t);
  assert.equal(inNode(t, 'await git.run(["status"], process.cwd());', { PATH }), 'failed ENOENT spawn git ENOENT');
  assert.equal(inNode(t, 'console.log(await git.version(), await git.isGitRepo(process.cwd()));', { PATH }), 'null false');
  assert.equal(inNode(t, 'console.log((await git.snapshot(process.cwd())).missing);', { PATH }), 'no-git', 'not "no repository"');
});

test('a folder that is gone gives the same error, and git still works after it', needsGit, async (t) => {
  const dir = tmp(t);
  await assert.rejects(git.run(['status'], path.join(dir, 'gone')), { code: 'ENOENT', message: 'spawn git ENOENT' });
  assert.match(await git.run(['--version'], dir), /^git version /);
});

test('only absolute PATH entries count, and only a program that needs no shell', () => {
  assert.equal(find({ Path: '.;tools;;C:\\a;"D:\\my git"' }, 'tools\\git.exe', 'git.exe', 'C:\\a\\git.cmd', 'D:\\my git\\git.exe').file, 'D:\\my git\\git.exe');
  assert.equal(find({ PATH: '.;C:\\a' }, 'git.exe', 'C:\\a\\git.cmd', 'C:\\a\\git.bat'), null);
  assert.equal(find({}), null);
  assert.deepEqual(findGit({ platform: 'linux', env: {}, fs: disk() }), { file: 'git', vars: {} });
});

test('behind the starter of Git for Windows the real program is started', () => {
  const env = { Path: 'C:\\Git\\cmd;C:\\Windows', HOMEDRIVE: 'C:', HOMEPATH: '\\Users\\me', USERPROFILE: 'D:\\local' };
  assert.deepEqual(find(env, 'C:\\Git\\cmd\\git.exe', 'C:\\Git\\mingw64\\bin\\git.exe'), {
    file: 'C:\\Git\\mingw64\\bin\\git.exe',
    vars: {
      HOME: 'C:\\Users\\me', MSYSTEM: 'MINGW64', PLINK_PROTOCOL: 'ssh',
      Path: 'C:\\Git\\mingw64\\bin;C:\\Git\\usr\\bin;C:\\Users\\me\\bin;C:\\Git\\cmd;C:\\Windows',
    },
  });
  const arm = find({ PATH: 'C:\\Git\\bin', HOME: 'E:\\h', PLINK_PROTOCOL: 'x', MSYSTEM: 'MSYS' }, 'C:\\Git\\bin\\git.exe', 'C:\\Git\\clangarm64\\bin\\git.exe');
  assert.equal(arm.file, 'C:\\Git\\clangarm64\\bin\\git.exe');
  assert.deepEqual(arm.vars, { HOME: 'E:\\h', MSYSTEM: 'CLANGARM64', PLINK_PROTOCOL: 'x', PATH: 'C:\\Git\\clangarm64\\bin;C:\\Git\\usr\\bin;E:\\h\\bin;C:\\Git\\bin' });
  // A home folder that is not there.
  assert.equal(find({ ...env, HOMEPATH: '\\gone' }, 'C:\\Git\\cmd\\git.exe', 'C:\\Git\\mingw32\\bin\\git.exe').vars.HOME, 'D:\\local');
});

test('the options chosen in the installer reach a hook, and system32 is nobody\'s home', () => {
  const fake = (text) => ({ ...disk('C:\\Git\\cmd\\git.exe', 'C:\\Git\\mingw64\\bin\\git.exe'), statSync: () => ({ isDirectory: () => true }), readFileSync: () => text });
  const vars = (env, text = '') => findGit({ platform: 'win32', env: { PATH: 'C:\\Git\\cmd', ...env }, fs: fake(text) }).vars;
  assert.equal(vars({}, 'MSYS=winsymlinks:nativestrict\r\n').MSYS, 'winsymlinks:nativestrict');
  assert.equal(vars({ MSYS: 'a' }, 'other=1\nMSYS=b\nMSYS=c').MSYS, 'c b a');
  assert.ok(!('MSYS' in vars({})));
  assert.equal(vars({ HOMEDRIVE: 'C:', HOMEPATH: '\\WINDOWS\\system32', USERPROFILE: 'D:\\local' }).HOME, 'D:\\local');
});

test('any other layout: what PATH gives, with nothing changed', () => {
  for (const file of ['C:\\scoop\\shims\\git.exe', 'C:\\Git\\cmd\\git.exe', 'C:\\Git\\mingw64\\bin\\git.exe', 'C:\\Git\\cmd\\git.com']) {
    assert.deepEqual(find({ PATH: path.win32.dirname(file) }, file, 'C:\\scoop\\mingw64\\bin\\git.exe', ...(file.endsWith('.com') ? ['C:\\Git\\mingw64\\bin\\git.exe'] : [])), { file, vars: {} });
  }
});

test('a hook or an alias sees the variables the starter would give', onWindows, (t) => {
  const show = `!"${process.execPath.replace(/\\/g, '/')}" -p "JSON.stringify(process.env)"`;
  for (const changes of [{}, { HOME: undefined }, { MSYSTEM: 'MSYS', PLINK_PROTOCOL: 'x' }, { MSYSTEM: undefined, TERM: undefined, PLINK_PROTOCOL: undefined }]) {
    const answer = JSON.parse(inNode(t, `
      const args = ['-c', ${JSON.stringify(`alias.variables=${show}`)}, 'variables'];
      const plain = require('child_process').spawnSync('git', args, { env: { ...process.env, GIT_TERMINAL_PROMPT: '0' }, encoding: 'utf8' }).stdout;
      console.log(JSON.stringify([JSON.parse(await git.run(args, process.cwd())), JSON.parse(plain)]));`, changes));
    // The one option git.js adds of its own.
    answer[0].GIT_CONFIG_PARAMETERS = answer[0].GIT_CONFIG_PARAMETERS.replace("'core.longpaths'='true' ", '');
    assert.deepEqual(answer[0], answer[1], JSON.stringify(changes));
  }
});

test('a time limit ends git itself', needsGit, async (t) => {
  // git talks to this server itself, so the connection lasts as long as git does.
  let closed;
  const over = new Promise((resolve) => { closed = resolve; });
  const sockets = [];
  const server = net.createServer((socket) => { sockets.push(socket); socket.on('error', () => {}); socket.on('close', () => closed('ended')); socket.resume(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { sockets.forEach(socket => socket.destroy()); server.close(); });
  const connected = new Promise(resolve => server.once('connection', resolve));
  const timeIsUp = heldTimers(t, 3_000);
  const asked = assert.rejects(git.run(['ls-remote', `git://127.0.0.1:${server.address().port}/x`], tmp(t), { timeout: 3_000 }), { timedOut: true });
  await connected;
  assert.equal(timeIsUp(), 1);
  await asked;
  let timer;
  const late = new Promise((resolve) => { timer = setTimeout(resolve, 60_000, 'still running'); });
  assert.equal(await Promise.race([over, late]), 'ended');
  clearTimeout(timer);
});
