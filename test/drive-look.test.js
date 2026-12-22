'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const EventEmitter = require('node:events');
const { fork, spawnSync } = require('node:child_process');
const path = require('node:path');
const { createDriveLook } = require('../drive-look');

/** drive-look.js with a stand-in for its process. */
function boot(quietMs) {
  const children = [];
  const look = createDriveLook({ quietMs, start: () => {
    const child = Object.assign(new EventEmitter(), { asked: [], killed: 0, unref() {}, send(root, done) { this.asked.push(root); done(null); }, kill() { this.killed++; } });
    children.push(child);
    return child;
  } });
  return { look, children };
}

test('one process for all questions, each answer to its own question', async () => {
  const { look, children } = boot();
  const d = look.behind('d:\\'), n = look.behind('n:\\'), q = look.behind('q:\\');
  assert.equal(children.length, 1);
  const [child] = children;
  assert.deepEqual(child.asked, ['d:\\', 'n:\\', 'q:\\']);
  child.emit('message', { root: 'q:\\', code: 'ENOENT' });
  child.emit('message', { root: 'n:\\', real: '\\\\server\\share', code: null });
  child.emit('message', { root: 'd:\\', real: 'D:\\', code: null });
  assert.deepEqual(await Promise.all([d, n]), ['D:\\', '\\\\server\\share']);
  await assert.rejects(q, { code: 'ENOENT' });
  look.end();
});

test('at the end of the app a look that is still out does not keep it: its process is ended, and none is started after that', async () => {
  const { look, children } = boot();
  look.behind('n:\\').catch(() => {});
  look.end();
  assert.equal(children[0].killed, 1);
  await assert.rejects(look.behind('n:\\'), { code: 'EIO' });
  assert.equal(children.length, 1);
});

test('a process that is lost gives no answer, and the next question starts another', async () => {
  const { look, children } = boot();
  const first = look.behind('n:\\');
  children[0].emit('exit', 1);
  await assert.rejects(first, { code: 'EIO' });
  look.behind('n:\\').catch(() => {});
  assert.equal(children.length, 2);
  look.end();
});

test('it ends when nothing is asked for a while', async () => {
  const { look, children } = boot(5);
  const asked = look.behind('d:\\');
  children[0].emit('message', { root: 'd:\\', real: 'D:\\', code: null });
  await asked;
  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.equal(children[0].killed, 1);
});

test('many looks that hang hold up no other: the process has a thread for each', () => {
  const { env } = JSON.parse(spawnSync(process.execPath, ['-e', `
    const cp = require('child_process');
    const real = cp.fork;
    cp.fork = (file, args, options) => { console.log(JSON.stringify({ env: options.env })); return real(file, args, options); };
    const look = require(${JSON.stringify(path.join(__dirname, '..', 'drive-look.js'))}).createDriveLook();
    look.behind(${JSON.stringify(path.parse(__dirname).root)}).then(() => look.end());
  `], { encoding: 'utf8', env: { ...process.env, KEPT: 'yes' } }).stdout);
  assert.ok(Number(env.UV_THREADPOOL_SIZE) >= 12);
  assert.equal(env.KEPT, 'yes');
});

test('the real process: a folder that is there, one that is not, and it goes when the app is gone', async (t) => {
  const look = createDriveLook();
  t.after(() => look.end());
  const { root } = path.parse(__dirname);
  assert.equal(await look.behind(root), root);
  await assert.rejects(look.behind(path.join(root, 'no-such-folder-here')), { code: 'ENOENT' });

  const alone = fork(path.join(__dirname, '..', 'drive-look.js'), [], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  await new Promise((resolve) => { alone.once('message', resolve); alone.send(root); });
  const gone = new Promise((resolve) => alone.once('exit', resolve));
  alone.disconnect();
  await gone;
});
