'use strict';
// node-pty keeps a thread per terminal that waits for its program, and the app
// cannot exit before that thread has ended. A terminal nobody ends at quit keeps
// electron.exe in the background for as long as its program runs.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { createPtyKeeper, QUIT_WAIT_MS } = require('../pty-quit');

/** Fake terminals: `ends` says whether closing one ends its program, `ready` is node-pty's own flag. */
function setup({ platform = 'win32' } = {}) {
  const log = [], alive = new Set(), terminals = [];
  let next = 100, clock = 0;
  const pty = {
    spawn(file, args, options) {
      const pid = next++;
      const { ends = true, ready = true } = options || {};
      let onExit, refuse = !!(options && options.throwsOnce);
      const terminal = {
        pid, _isReady: ready,
        kill() { if (refuse) { refuse = false; throw new Error('busy'); } log.push(`close ${pid}`); if (ready && ends) alive.delete(pid); },
        onExit(fn) { onExit = fn; return { dispose() {} }; },
        exit() { alive.delete(pid); onExit({ exitCode: 0 }); },
      };
      alive.add(pid);
      terminals.push(terminal);
      return terminal;
    },
  };
  const keeper = createPtyKeeper({
    pty, platform, closePty: (p) => p.kill(), now: () => clock, pause: (ms) => { clock += ms; },
    log: { info() {}, warn: (...a) => log.push('warn ' + a.join(' ')) },
    processKill(pid, signal) {
      if (!alive.has(pid)) throw Object.assign(new Error('gone'), { code: 'ESRCH' });
      if (signal !== 0) { log.push(`end ${pid} ${signal}`); alive.delete(pid); }
    },
  });
  return { keeper, log, alive, terminals, clock: () => clock, wait: (ms) => { clock += ms; } };
}

test('a quit closes a terminal that nothing else closed, such as the hidden Stats run', () => {
  const s = setup();
  s.keeper.spawn('claude', ['/stats'], {});
  s.keeper.closeAll();
  s.keeper.endLeft();
  assert.deepEqual(s.log, ['close 100']);
  assert.equal(s.clock(), 0, 'nothing to wait for');
});

test('one that was closed already is not closed twice, one that has ended not at all', () => {
  const s = setup();
  const closed = s.keeper.spawn('a', [], { ends: false });
  s.keeper.spawn('b', [], {});
  closed.kill();
  s.terminals[1].exit();
  s.keeper.closeAll();
  assert.deepEqual(s.log, ['close 100']);
});

test('a second close while the program is still ending never reaches node-pty', () => {
  // Measured: the second ClosePseudoConsole on one handle ends the app (0xc0000374).
  const s = setup();
  const terminal = s.keeper.spawn('a', [], { ends: false });
  terminal.kill();
  s.wait(QUIT_WAIT_MS - 1);
  terminal.kill();
  s.keeper.closeAll();
  assert.deepEqual(s.log, ['close 100'], 'and the program keeps its time to end by itself');
});

test('a second close after that time ends the program itself', () => {
  const s = setup();
  const terminal = s.keeper.spawn('a', [], { ends: false });
  terminal.kill();
  s.wait(QUIT_WAIT_MS);
  terminal.kill();
  assert.deepEqual(s.log, ['close 100', 'end 100 SIGKILL']);
});

test('a close after the program has ended does nothing', () => {
  const s = setup();
  const terminal = s.keeper.spawn('a', [], {});
  terminal.exit();
  terminal.kill();
  assert.deepEqual(s.log, []);
});

test('a direct kill, as tasks and the Stats run make it, takes the fast close', () => {
  const closed = [];
  const agent = {};
  const inner = { pid: 7, _agent: agent, onExit() {}, kill() { closed.push('node-pty'); } };
  const keeper = createPtyKeeper({
    pty: { spawn: () => inner }, log: {}, now: () => 0,
    closePty(p) { closed.push(p._agent === agent ? 'fast close' : 'no agent'); p.kill(); },
  });
  keeper.spawn('a', [], {}).kill();
  assert.deepEqual(closed, ['fast close', 'node-pty']);
});

test('a close that threw can be tried again', () => {
  const s = setup();
  const terminal = s.keeper.spawn('a', [], { throwsOnce: true });
  assert.throws(() => terminal.kill(), /busy/);
  terminal.kill();
  assert.deepEqual(s.log, ['close 100']);
});

test('a terminal without a pid yet is never ended by pid: pid 0 would be the app itself', () => {
  const s = setup();
  const terminal = s.keeper.spawn('a', [], { ends: false });
  terminal.pid = 0;
  s.alive.add(0);
  terminal.kill();
  s.wait(QUIT_WAIT_MS);
  terminal.kill();
  assert.deepEqual(s.log, ['close 100']);
});

test('nothing starts once the quit has begun, and the caller is told', () => {
  const s = setup();
  s.keeper.closeAll();
  assert.throws(() => s.keeper.spawn('claude', [], {}), /quitting/);
  assert.equal(s.terminals.length, 0);
});

test('a terminal so new that node-pty puts its close off is ended at once', () => {
  const s = setup();
  s.keeper.spawn('claude', [], { ready: false });
  s.keeper.closeAll();
  s.keeper.endLeft();
  assert.deepEqual(s.log, ['close 100', 'end 100 SIGKILL']);
  assert.equal(s.clock(), 0);
});

test('a program that ignores the close gets its time, then it is ended and named in the log', () => {
  const s = setup();
  s.keeper.spawn('claude', [], { ends: false });
  s.keeper.closeAll();
  s.keeper.endLeft();
  assert.equal(s.log[1], 'end 100 SIGKILL');
  assert.match(s.log[2], /^warn .*100/);
  assert.ok(s.clock() >= QUIT_WAIT_MS && s.clock() < QUIT_WAIT_MS + 200, String(s.clock()));
});

test('a program that ends during the wait is not waited for any longer', () => {
  const s = setup();
  s.keeper.spawn('claude', [], { ends: false });
  s.keeper.closeAll();
  const { alive } = s;
  const has = alive.has.bind(alive);
  let asked = 0;
  alive.has = (pid) => { if (++asked === 4) alive.delete(pid); return has(pid); };
  s.keeper.endLeft();
  assert.deepEqual(s.log, ['close 100']);
  assert.ok(s.clock() < 500);
});

test('a close that throws does not keep the others from being closed', () => {
  const s = setup();
  s.keeper.spawn('a', [], {}).kill = () => { throw new Error('no'); };
  s.keeper.spawn('b', [], {});
  s.keeper.closeAll();
  s.keeper.endLeft();
  assert.deepEqual(s.alive.size, 0);
  assert.ok(s.log.includes('close 101'));
});

test('without a quit nothing is ended: app.exit alone, as the reloader calls it, is left as it was', () => {
  const s = setup();
  s.keeper.spawn('a', [], {});
  s.keeper.endLeft();
  assert.deepEqual(s.log, []);
});

test('main.js starts every terminal through the keeper and calls it at the end of a quit', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(src, /^const lateStart = require\('\.\/late-start'\)\.createLateStart\(\{ pty: ptyLaunches, closePty, /m);
  assert.match(src, /^const pty = require\('\.\/pty-quit'\)\.createPtyKeeper\(\{ pty: lateStart, closePty: lateStart\.closePty, releasePty, log \}\);$/m);
  assert.match(src, /^const ptyLaunches = require\('\.\/pty-spawn'\)\.createPtySpawner\(\{ pty: require\('node-pty'\), log, mode: process\.env\.SWITCHBOARD_PTY_CONNECT, copiesDir: path\.join\(app\.getPath\('userData'\), 'pty-native'\) \}\);$/m);
  assert.equal(src.match(/require\('node-pty'\)/g).length, 1);
  const tasks = src.slice(src.indexOf('createTaskManager({'));
  assert.match(tasks.slice(0, tasks.indexOf('\n});')), /^ {2}pty,$/m);
  const quit = src.slice(src.indexOf("app.on('before-quit', (event) => {"));
  const body = quit.slice(0, quit.indexOf('\n});'));
  assert.ok(body.indexOf('pty.closeAll()') > body.indexOf("ptyGuard.kill(session, '[quit]'"), 'after the sessions, whose stop is logged');
  assert.match(src, /^app\.on\('quit', \(\) => pty\.endLeft\(\)\);$/m);
});

test('a terminal is let go when its program has ended, however it ended', () => {
  const freed = [];
  const ends = [];
  const pty = { spawn: () => { const t = { pid: 5, kill() {}, onExit(fn) { ends.push(fn); } }; return t; } };
  const keeper = createPtyKeeper({ pty, closePty: (p) => p.kill(), releasePty: (t) => freed.push(t), log: {} });
  const byItself = keeper.spawn('a'), closed = keeper.spawn('b');
  closed.kill();
  assert.deepEqual(freed, []);
  for (const end of ends) end({ exitCode: 0 });
  assert.deepEqual(freed, [byItself, closed]);
});

test('the exit of the app closes the pipe of every terminal, also of one that has just ended', () => {
  const { EventEmitter } = require('node:events');
  const pipes = [];
  const keeper = createPtyKeeper({
    pty: { spawn() {
      const pipe = Object.assign(new EventEmitter(), { closed: 0, destroy() { this.closed++; } });
      pipes.push(pipe);
      return { pid: 1, _agent: { _outSocket: pipe }, kill() {}, onExit(fn) { pipe.ended = fn; } };
    } },
    closePty() {}, log: { warn() {} },
  });
  for (let i = 0; i < 3; i++) keeper.spawn('claude', [], {});
  pipes[1].ended({ exitCode: 0 }); // its text can still be on the way
  pipes[2].emit('close');          // node-pty has closed it
  keeper.letGo();
  assert.deepEqual(pipes.map((pipe) => pipe.closed), [1, 1, 0]);
});

test('a terminal without such a pipe (not on Windows) is left alone at the exit', () => {
  const s = setup();
  s.keeper.spawn('claude', [], {});
  s.keeper.letGo();
});

test('a quit waits until the end of each program was told, also of one that had to be ended', async () => {
  const s = setup();
  s.keeper.spawn('a', [], {});
  s.keeper.spawn('b', [], { ends: false });
  const { launches } = s.keeper;
  assert.equal(launches.liveCount(), 2);
  s.keeper.closeAll();
  assert.equal(await launches.whenAllEnded(1), false, 'nobody was told of an end yet');
  launches.endLeft();
  assert.deepEqual(s.log.filter((line) => line.startsWith('end')), ['end 101 SIGKILL'], 'only the one that is still there');
  const all = launches.whenAllEnded(60000);
  s.terminals[0].exit();
  assert.equal(launches.liveCount(), 1);
  s.terminals[1].exit();
  assert.equal(await all, true);
  assert.equal(await launches.whenAllEnded(1), true, 'and at once when none is there');
});

test('off Windows the quit of the app is held by these terminals', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  assert.match(main, /^const quitPrograms = process\.platform === 'win32' \? \{ launches: ptyLaunches \} : \{ launches: pty\.launches, endLeftMs: require\('\.\/pty-quit'\)\.QUIT_WAIT_MS \};$/m);
});
