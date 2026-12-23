'use strict';
// Launch without Git Bash (task L): the three places of main.js that no other
// test cuts, run in a vm against fakes (test-support/source-cut.js): the
// scheduler's runScheduleCommand, the base environment of every child, and the
// get-shell-profiles handler. The launch rules themselves are launch-plan.js's
// and have their own tests (test/launch-plan.test.js); here main.js is held to
// asking them.

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const fs = require('fs');
const path = require('path');

const { cut, load, peek } = require('../test-support/source-cut');
const launchPlan = require('../launch-plan');
const { shellArgs, quoteArgvForShell } = require('../shell-profiles');

const MAIN = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const once = (marker) => assert.equal(MAIN.split(marker).length - 1, 1, 'the marker stands once in main.js: ' + marker);

const SCHEDULE_START = 'function runScheduleCommand(';
const SCHEDULE_END = '// --- Global stop, process custody, shared usage poll';
const ENV_START = "const { buildPtyEnv, TERMINAL_IDENTITY_ENV, statsPtyEnv } = require('./pty-env');";
const ENV_END = '// The pty guard: the one gate for every terminal write, resize and kill';
const PROFILES_START = "ipcMain.handle('get-shell-profiles', async () =>";
const LOCALE_START = "    // Git's name for the locale, for later launches.";
const LOCALE_END = '    // Token store: opened 3 s later';
const PROFILES_END = "function effectiveSettings(projectPath) {";

const CLAUDE_EXE = 'C:\\bin\\claude.exe';
const CLAUDE_CMD = 'C:\\bin\\claude.cmd';
const PATH_ERROR = "the program claude was not found. Install Claude Code, then restart Switchboard. (It is looked for in the PATH of the app, not in one that only a shell profile sets.)";

function fakeLog() {
  const lines = [];
  const at = (level) => (...args) => { lines.push(level + ' ' + args.map((a) => (a && a.message ? a.message : String(a))).join(' ')); };
  return { lines, error: at('error'), warn: at('warn'), info: at('info'), debug: at('debug') };
}

/** A Windows file system that holds only the files named. */
const windowsFs = (...files) => ({
  existsSync: (p) => files.includes(p),
  lstatSync: (p) => (files.includes(p) ? { isSymbolicLink: () => false } : undefined),
});

const fakeChild = (pid) => Object.assign(new EventEmitter(), { pid, stderr: new EventEmitter() });

/** The scheduler's function, loaded with exactly the names it is handed. */
function bootScheduler({ host, profile = { id: 'auto', path: 'C:\\pwsh\\pwsh.exe', args: [] }, halted = false, closing = false, stays = false, spawn = null, child = null, cleanPtyEnv = { Path: 'C:\\bin;C:\\Windows\\System32' } }) {
  once(SCHEDULE_START);
  once(SCHEDULE_END);
  const log = fakeLog();
  const spawns = [];
  const events = [];
  const registered = [];
  const reports = [];
  const ended = [];
  let stops = 0;
  let last = null;
  const context = load(cut('main.js', SCHEDULE_START, SCHEDULE_END), {
    file: 'main.js',
    globals: {
      getSetting: () => ({ shellProfile: 'auto' }),
      SETTING_DEFAULTS: { shellProfile: 'auto' },
      resolveShell: () => profile,
      driverStore: {
        isHalted: () => (halted ? { halted: true, reason: 'stop in force' } : { halted: false }),
        appendEvent: (...args) => events.push(args), paths: () => ({ dir: 'the registry' }),
      },
      runsAreOver: closing,
      log,
      cpSpawn: (file, args, options) => {
        spawns.push({ file, args, options });
        last = child || (spawn && spawn()) || fakeChild(7000 + spawns.length);
        // As workers/spawn.js: it is in the registry before anybody hears that it runs.
        if (options.record?.dir === 'the registry' && last.pid !== undefined) registered.push({ ...options.record, pid: last.pid });
        return last;
      },
      mainFaults: { report: (...args) => reports.push(args) },
      custody: { stops: () => stops, unregister() {}, endChild: (one) => ended.push(one.pid) },
      cleanPtyEnv,
      LAUNCH_HOST: host,
      planLaunch: launchPlan.planLaunch,
      launchLogLine: launchPlan.launchLogLine,
    },
  });
  let done = 0;
  // As spawn-off-main.js: that it runs is said a moment later, here at once unless it stays in its start.
  const run = (argv = ['-p', 'the task'], name = 'nightly') => {
    const answer = context.runScheduleCommand(argv, 'C:\\proj', name, () => { done++; });
    if (!stays && last?.pid !== undefined) last.emit('spawn');
    return answer;
  };
  return { run, ended, halt: () => { halted = true; stops++; }, lift: () => { halted = false; }, log, spawns, events, registered, reports, done: () => done, cleanPtyEnv };
}

test('main-launch-wiring: the scheduler asks launch-plan.js; the HALT gate decides first, a missing claude starts nothing, and every child gets an array', async (t) => {
  await t.test('halted: nothing is spawned, onDone is called once, SPAWN_VETOED is appended', () => {
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_EXE), gitBash: null }, halted: true });
    s.run();
    assert.equal(s.spawns.length, 0);
    assert.equal(s.done(), 1);
    assert.deepEqual(s.events.map((e) => e[0]), ['SPAWN_VETOED']);
  });

  await t.test('on Windows with claude not found: nothing is spawned, an error is logged, onDone is called once', () => {
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(), gitBash: null } });
    s.run();
    assert.equal(s.spawns.length, 0);
    assert.equal(s.done(), 1);
    const errors = s.log.lines.filter((line) => line.startsWith('error '));
    assert.equal(errors.length, 1, 'one error line');
    assert.ok(errors[0].includes(PATH_ERROR), errors[0]);
  });

  await t.test('halted AND claude not found: the veto is what is logged (the gate decides first)', () => {
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(), gitBash: null }, halted: true });
    s.run();
    assert.equal(s.spawns.length, 0);
    assert.equal(s.done(), 1);
    assert.deepEqual(s.events.map((e) => e[0]), ['SPAWN_VETOED']);
    assert.equal(s.log.lines.filter((line) => line.includes('VETOED')).length, 1);
    assert.equal(s.log.lines.filter((line) => line.includes(PATH_ERROR)).length, 0, 'the not-found branch did not run');
  });

  await t.test('on Windows with claude.exe: cpSpawn starts it directly with an array, custody with the needle claude, and the two log lines', () => {
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_EXE), gitBash: null } });
    s.run(['-p', 'two words'], 'nightly');
    assert.equal(s.spawns.length, 1);
    const { file, args, options } = s.spawns[0];
    assert.equal(file, CLAUDE_EXE);
    assert.ok(Array.isArray(args), 'child_process is handed an array');
    assert.deepEqual([...args], ['-p', 'two words']);
    assert.deepEqual({ ...options.env }, { ...s.cleanPtyEnv, FORCE_COLOR: '0' });
    assert.equal(s.registered.length, 1);
    assert.equal(s.registered[0].cmdlineNeedle, 'claude');
    assert.ok(s.log.lines.includes('info [schedule] Running: ' + CLAUDE_EXE + ' with 2 arguments'), s.log.lines.join('\n'));
    assert.ok(s.log.lines.some((line) => line.startsWith('info [launch] kind=schedule name=nightly how=direct file=' + CLAUDE_EXE)), s.log.lines.join('\n'));
    assert.equal(s.done(), 0, 'the run is still going');
  });

  await t.test('on Windows with only claude.cmd, a pwsh profile and no Git Bash: cmd gets the line, and cpSpawn still an array', () => {
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_CMD), gitBash: null }, profile: { id: 'pwsh', path: 'C:\\pwsh\\pwsh.exe', args: [] } });
    s.run();
    assert.equal(s.spawns.length, 1);
    assert.equal(s.spawns[0].file, 'cmd.exe');
    assert.equal(s.spawns[0].options.windowsVerbatimArguments, true);
    assert.ok(Array.isArray(s.spawns[0].args), 'an array, so .join and child_process both hold');
  });

  await t.test('on Windows with only claude.cmd and a cmd profile: the command is one element, passed on as it stands', () => {
    const profile = { id: 'cmd', path: 'C:\\Windows\\System32\\cmd.exe', args: [] };
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_CMD), gitBash: null }, profile });
    s.run(['-p', 'two words']);
    assert.deepEqual([...s.spawns[0].args], [`/s /c "${CLAUDE_CMD} ^"-p^" ^"two words^""`]);
    assert.equal(s.spawns[0].options.windowsVerbatimArguments, true);
    const direct = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_EXE), gitBash: null }, profile });
    direct.run();
    assert.equal(direct.spawns[0].options.windowsVerbatimArguments, false, 'claude.exe itself is started as before');
  });

  await t.test('a child that cannot be started: its error is heard and logged, and onDone is called once', async () => {
    // A real spawn of a program that is not there: no pid, and an 'error' event a moment later.
    let child;
    const spawn = () => { child = require('child_process').spawn(path.join(__dirname, 'no-such-program')); return child; };
    const s = bootScheduler({ host: { platform: 'win32', fs: windowsFs(CLAUDE_EXE), gitBash: null }, spawn });
    s.run();
    assert.equal(child.pid, undefined);
    assert.ok(child.listenerCount('error') > 0, 'without a listener the event ends the app');
    await new Promise((resolve) => child.once('error', resolve));
    assert.equal(s.done(), 1);
    assert.equal(s.registered.length, 0);
    const errors = s.log.lines.filter((line) => line.startsWith('error '));
    assert.equal(errors.length, 1, errors.join('\n'));
    assert.match(errors[0], /nightly error: .*ENOENT/);
  });

  await t.test('on linux: cpSpawn(shell, shellArgs(...)) as today', () => {
    const profile = { id: 'bash', path: '/bin/bash', args: [] };
    const s = bootScheduler({ host: { platform: 'linux', fs: null, gitBash: null }, profile, cleanPtyEnv: { PATH: '/usr/bin' } });
    const argv = ['-p', 'the task'];
    s.run(argv);
    assert.equal(s.spawns.length, 1);
    assert.equal(s.spawns[0].file, '/bin/bash');
    assert.deepEqual([...s.spawns[0].args], shellArgs('/bin/bash', 'claude ' + quoteArgvForShell('/bin/bash', argv), [], 'linux'));
  });
});

test('main-launch-wiring: a run that did not start or did not end well is said', async (t) => {
  const host = { platform: 'win32', fs: windowsFs(CLAUDE_EXE), gitBash: null };

  await t.test('the caller gets the reason: the stop, a missing claude; and nothing when it runs', async () => {
    assert.match(bootScheduler({ host, halted: true }).run(), /Scheduled tasks are stopped/);
    assert.equal(bootScheduler({ host: { ...host, fs: windowsFs() } }).run(), PATH_ERROR);
    assert.equal(await bootScheduler({ host }).run(), null);
  });

  await t.test('a global stop that comes while the program is being started ends it once it runs', async () => {
    const child = fakeChild(9);
    const s = bootScheduler({ host, child, stays: true });
    const answer = s.run();
    s.halt();
    child.emit('spawn');
    assert.match(await answer, /Scheduled tasks are stopped/);
    assert.deepEqual([s.registered.map(({ pid }) => pid), s.ended], [[9], [9]]);
  });

  await t.test('also when the stop is lifted again before the program runs', async () => {
    const child = fakeChild(9);
    const s = bootScheduler({ host, child, stays: true });
    const answer = s.run();
    s.halt();
    s.lift();
    child.emit('spawn');
    assert.match(await answer, /Scheduled tasks are stopped: stopped while it was being started/);
    assert.deepEqual(s.ended, [9]);
  });

  await t.test('none is started once the quit has ended those that ran', () => {
    const s = bootScheduler({ host, closing: true });
    assert.equal(s.run(), 'Switchboard is closing.');
    assert.deepEqual([s.spawns.length, s.done()], [0, 1]);
  });

  await t.test('one that could not be recorded was ended, and that is the reason', async () => {
    const child = fakeChild(undefined);
    const s = bootScheduler({ host, child });
    const answer = s.run();
    child.emit('error', Object.assign(new Error('no space'), { code: 'NOT_RECORDED' }));
    assert.equal(await answer, 'The run could not be recorded, so it was ended: no space');
    assert.equal(s.done(), 1);
  });

  await t.test('a program that cannot be started is an answer with the reason, not an uncaught error', async () => {
    const child = fakeChild(undefined);
    const s = bootScheduler({ host, child });
    const answer = s.run();
    child.emit('error', new Error('spawn EACCES'));
    assert.match(await answer, /claude\.exe could not be started: spawn EACCES/);
    assert.ok(s.log.lines.some((line) => line.includes('spawn EACCES')));
    assert.equal(s.done(), 1);
  });

  await t.test('a run that ends with an error is named, with its last line; one that ends well is not', () => {
    const child = fakeChild(5);
    const s = bootScheduler({ host, child });
    s.run();
    child.stderr.emit('data', 'warning: x\n'.repeat(100000) + 'Error: not logged in\n');
    child.emit('exit', 1);
    assert.deepEqual(s.reports, [['schedule', 'nightly: Claude ended with code 1. Error: not logged in']]);
    assert.ok(s.log.lines.every((line) => line.length < 70000), 'what it printed does not fill the log');
    // With -p claude says some things as its answer, on stdout: a limit that is reached, for one.
    const answer = Object.assign(fakeChild(7), { stdout: new EventEmitter() });
    const told = bootScheduler({ host, child: answer });
    told.run();
    answer.stdout.emit('data', 'thinking\n'.repeat(100000) + 'Credit balance is too low\n');
    answer.emit('exit', 1);
    assert.deepEqual(told.reports, [['schedule', 'nightly: Claude ended with code 1. Credit balance is too low']]);
    assert.equal(told.spawns[0].options.stdio[1], 'pipe');
    assert.ok(told.log.lines.some((line) => line.includes('Credit balance is too low') && line.length < 70000));
    const fine = fakeChild(6);
    const ok = bootScheduler({ host, child: fine });
    ok.run();
    fine.emit('exit', 0);
    assert.deepEqual(ok.reports, []);
  });
});

test('main-launch-wiring: the base environment of every child is buildPtyEnv(process.env, platform, windowsEnvFacts()), with one [launch-env] line when there are facts', () => {
  once(ENV_START);
  once(ENV_END);
  const block = cut('main.js', ENV_START, ENV_END);
  const boot = (facts) => {
    const env = { Path: 'C:\\Windows\\System32', USERPROFILE: 'C:\\Users\\u' };
    const calls = { facts: 0, build: [] };
    const built = { LANG: 'en_US.UTF-8', Path: 'C:\\Windows\\System32' };
    const log = fakeLog();
    const modules = {
      './pty-env': {
        buildPtyEnv: (...args) => { calls.build.push(args); return built; },
        TERMINAL_IDENTITY_ENV: {},
        statsPtyEnv: () => ({}),
      },
      './shell-profiles': { windowsEnvFacts: () => { calls.facts++; return facts; } },
    };
    const context = load(block, {
      file: 'main.js',
      globals: {
        process: { platform: 'win32', env },
        // One load of its own, without the pty harness: its require hands the fakes.
        require: (name) => {
          assert.ok(Object.prototype.hasOwnProperty.call(modules, name), 'the block required ' + name);
          return modules[name];
        },
        log,
      },
    });
    return { env, calls, built, log, cleanPtyEnv: peek(context, 'cleanPtyEnv') };
  };

  const facts = { git: { root: 'C:\\Git', bash: 'C:\\Git\\bin\\bash.exe' }, locale: 'en_US.UTF-8', intl: 'en-US', ms: 42 };
  const withFacts = boot(facts);
  assert.equal(withFacts.calls.facts, 1, 'windowsEnvFacts is called once');
  assert.equal(withFacts.calls.build.length, 1);
  assert.equal(withFacts.calls.build[0][0], withFacts.env);
  assert.equal(withFacts.calls.build[0][1], 'win32');
  assert.equal(withFacts.calls.build[0][2], facts);
  assert.equal(withFacts.cleanPtyEnv, withFacts.built, 'cleanPtyEnv is what buildPtyEnv gave');
  const envLines = withFacts.log.lines.filter((line) => line.includes('[launch-env]'));
  assert.equal(envLines.length, 1);
  assert.match(envLines[0], /^info \[launch-env\] lang=en_US\.UTF-8 from=(git|intl|default) ms=42$/);

  const noFacts = boot(null);
  assert.equal(noFacts.calls.facts, 1);
  assert.equal(noFacts.calls.build[0][2], null);
  assert.equal(noFacts.log.lines.filter((line) => line.includes('[launch-env]')).length, 0, 'no line without facts');
});

test('main-launch-wiring: get-shell-profiles looks for the shells again, marks the profile Auto picks on Windows, and answers the profiles as they are elsewhere', async () => {
  once(PROFILES_START);
  once(PROFILES_END);
  const block = cut('main.js', PROFILES_START, PROFILES_END);
  const profiles = [
    { id: 'cmd', name: 'Command Prompt', path: 'C:\\Windows\\System32\\cmd.exe' },
    { id: 'powershell', name: 'Windows PowerShell', path: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
    { id: 'pwsh', name: 'PowerShell 7', path: 'C:\\pwsh\\pwsh.exe' },
  ];
  const boot = (platform) => {
    const handlers = new Map();
    load(block, {
      file: 'main.js',
      globals: {
        ipcMain: { handle: (channel, fn) => handlers.set(channel, fn) },
        refreshShellProfiles: async () => profiles,
        markAutoPick: launchPlan.markAutoPick,
        process: { platform, env: { COMSPEC: 'C:\\Windows\\System32\\cmd.exe' } },
      },
    });
    return handlers.get('get-shell-profiles');
  };

  const onWindows = await boot('win32')();
  assert.deepEqual(onWindows.filter((p) => p.autoPick).map((p) => p.id), ['pwsh'], 'pwsh is marked');
  assert.deepEqual(onWindows.map((p) => p.id), ['cmd', 'powershell', 'pwsh']);

  const onLinux = await boot('linux')();
  assert.deepEqual([...onLinux], profiles);
  assert.equal(onLinux.some((p) => p.autoPick), false);
});

test('main-launch-wiring: the start asks for git\'s locale, and the answer is filled into cleanPtyEnv in place', () => {
  once(LOCALE_START);
  once(LOCALE_END);
  const asked = [];
  const launchFacts = { localeExe: 'C:\\Git\\usr\\bin\\locale.exe', locale: null };
  const cleanPtyEnv = { LANG: 'en_US.UTF-8', Path: 'C:\\Windows\\System32' };
  load(cut('main.js', LOCALE_START, LOCALE_END), {
    file: 'main.js',
    globals: {
      launchFacts,
      cleanPtyEnv,
      renewLocaleAfterStart: (...args) => asked.push(args),
      buildPtyEnv: (env, platform, facts) => ({ LANG: facts.locale, Path: env.Path }),
      process: { platform: 'win32', env: { Path: 'C:\\Windows\\System32' } },
      log: fakeLog(),
    },
  });
  assert.equal(asked.length, 1);
  assert.equal(asked[0][0], launchFacts);
  asked[0][1].apply({ ...launchFacts, locale: 'nl_NL.UTF-8' });
  assert.equal(cleanPtyEnv.LANG, 'nl_NL.UTF-8', 'the object the task manager holds is the one that changed');
});
