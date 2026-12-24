// Spawns and tracks the tasks task-config.js resolved.
//
// Every task runs in its own PTY so its output is a real terminal (colors,
// progress bars, an interactive prompt), and the PTY lives in the main process
// so a renderer reload reattaches to a still-running server instead of
// orphaning it.
//
// Ported from upstream d4a51aa. Three differences, each because something this
// fork owns is not what upstream assumed:
//
//   1. TRUST GATE (security (c)). startTask refuses to spawn a (project, label)
//      pair the user has not explicitly confirmed, and returns the resolved
//      command graph for the renderer to show. The confirmation is bound to a
//      fingerprint of what actually runs, not to the label, so a trusted
//      "build" that becomes `curl | sh` after a git pull asks again.
//
//   2. baseEnv defaults to buildPtyEnv(process.env), not to process.env.
//      Upstream has no pty-env module. This fork's pty-env.js strips
//      ELECTRON_*, NODE_OPTIONS and the inherited CLAUDE_CODE_* session markers
//      (CLAUDE_CODE_MESSAGING_SOCKET/TOKEN, CLAUDE_CODE_CHILD_SESSION, ...)
//      from anything it spawns. Handing raw process.env to a task PTY would
//      point a task that runs `claude` at the PARENT session's IPC channel and
//      make its transcript silently not save -- the exact failure pty-env.js
//      exists to prevent, reintroduced through a second spawn path. The host
//      should still pass its own `baseEnv` (main.js already has cleanPtyEnv at
//      main.js:65); this default only makes the module safe on its own.
//
//   3. node-pty is required lazily, so requiring this module in a plain
//      `node --test` process does not pull in the native addon.
//
// Renderer-facing serialization deliberately drops `env`: the values can be
// secrets read out of a project's own .env. Names travel as `envKeys`.

'use strict';

const fs = require('fs');
const path = require('path');

const {
  describeTaskRun,
  isTaskTrusted,
  loadProjectTasks,
  recordTaskTrust,
  resolveTaskGraph,
  taskFileForWorkspace,
  taskRunFingerprint,
} = require('./task-config');
const { buildPtyEnv } = require('./pty-env');
const {
  isCmdShell,
  isWslShell,
  quoteArgvForShell,
  quoteProgramForShell,
  resolveShell,
  shellArgs,
  windowsToWslPath,
} = require('./shell-profiles');
const { cmdStartsBatch, commandForShell, findExecutable, isPowerShell, windowsCommandLine, withExitSuffix } = require('./launch-plan');
const { cmdCommandLine } = require('./windows-quote');
const { QUIT_WAIT_MS } = require('./pty-quit');
const { watchFolder } = require('./folder-watch');
const { createDeflate, createInflate } = require('./small-zlib');

const MAX_BUFFER_SIZE = 256 * 1024;
const deflate = createDeflate();
const inflate = createInflate();

let nodePty = null;
function defaultPty() {
  if (!nodePty) nodePty = require('node-pty');
  return nodePty;
}

function taskKey(projectPath, label) {
  return `${projectPath}\0${label}`;
}

/** The args behind the command, each quoted unless it is shell text (task-config.js isShellText). */
function argsText(shell, task, options) {
  return task.args.map((arg, index) => ` ${task.argsAsWritten?.[index] ? arg : quoteArgvForShell(shell, [arg], options)}`).join('');
}

function collapseCaseDuplicateKeys(env) {
  const last = new Map();
  for (const key of Object.keys(env)) last.set(key.toLowerCase(), key);
  const collapsed = {};
  for (const key of Object.keys(env)) {
    if (last.get(key.toLowerCase()) === key) collapsed[key] = env[key];
  }
  return collapsed;
}

function createTaskManager(options = {}) {
  const runs = new Map();
  const watchers = new Map();
  const dirOf = new WeakMap(); // watcher -> the folder it is on
  const spawnPty = options.pty || null;
  const loadTasks = options.loadProjectTasks || loadProjectTasks;
  const baseEnv = options.baseEnv || buildPtyEnv(process.env);
  const platform = options.platform || process.platform;
  const fsLike = options.fs || fs;
  const logger = options.log || console;
  const send = options.send || (() => {});
  const getShellProfile = options.getShellProfile || (() => resolveShell('auto'));
  // Project worktrees live under <project>/repos/<name>, which the path-shape
  // inference in task-config cannot see; the caller looks their parent up.
  const resolveParent = options.resolveWorktreeParent || (() => null);

  // (c) Trust store. In-memory unless the host injects persistence, which is
  // the safe default: with no store, every task asks on its first run of the
  // session rather than silently inheriting someone else's answer.
  let memoryTrust = options.initialTrust ? { ...options.initialTrust } : {};
  const readTrust = options.readTrust || (() => memoryTrust);
  const writeTrust = options.writeTrust || (store => { memoryTrust = store; });

  function serializeRun(run, includeOutput = false) {
    if (!run) return null;
    const result = {
      projectPath: run.projectPath,
      label: run.label,
      type: run.type,
      state: run.state,
      running: run.state === 'running',
      startedAt: run.startedAt,
      endedAt: run.endedAt,
      exitCode: run.exitCode,
      signal: run.signal,
      error: run.error,
      stopRequested: !!run.stopRequested,
      virtual: !!run.virtual,
    };
    if (includeOutput) result.output = outputOf(run);
    return result;
  }

  function emitState(run) {
    send('task-state-changed', serializeRun(run));
  }

  function trimBuffer(run) {
    while (run.outputBufferSize > MAX_BUFFER_SIZE && run.outputBuffer.length > 1) {
      run.outputBufferSize -= Buffer.byteLength(run.outputBuffer.shift());
    }
  }

  /**
   * Every task that ever ran keeps its output, for its log. Of one that has
   * ended it is kept packed, in about a tenth of the memory; nothing is dropped.
   */
  function packOutput(run) {
    if (run.packedOutput || !run.outputBuffer.length) return;
    const text = run.outputBuffer.join('');
    if (!text.isWellFormed()) return; // half a character would not come back as it was
    run.packedOutput = deflate(text);
    run.outputBuffer = [];
  }

  function outputOf(run) {
    return run.packedOutput ? inflate(run.packedOutput) : run.outputBuffer.join('');
  }

  function appendOutput(run, data, visited = new Set()) {
    if (!run || visited.has(run.key)) return;
    visited.add(run.key);
    const text = String(data);
    if (run.packedOutput) {
      run.outputBuffer = [outputOf(run)];
      run.packedOutput = null;
    }
    run.outputBuffer.push(text);
    run.outputBufferSize += Buffer.byteLength(text);
    trimBuffer(run);
    send('task-output', run.projectPath, run.label, text);
    for (const subscriberKey of run.subscribers) {
      appendOutput(runs.get(subscriberKey), text, visited);
    }
  }

  function createRun(projectPath, task) {
    const key = taskKey(projectPath, task.label);
    let run = runs.get(key);
    if (!run) {
      run = {
        key,
        projectPath,
        label: task.label,
        type: task.type,
        state: 'idle',
        outputBuffer: [],
        outputBufferSize: 0,
        packedOutput: null,
        subscribers: new Set(),
        children: new Set(),
      };
      runs.set(key, run);
    }
    run.type = task.type;
    return run;
  }

  function resetRun(run, { virtual = false } = {}) {
    run.state = 'running';
    run.virtual = virtual;
    run.startedAt = Date.now();
    run.endedAt = null;
    run.exitCode = null;
    run.signal = null;
    run.error = null;
    run.stopRequested = false;
    run.killSent = false;
    run.inputWarned = false;
    run.outputBuffer = [];
    run.outputBufferSize = 0;
    run.packedOutput = null;
    run.children = new Set();
    run.orchestrationPending = virtual;
    run.process = null;
    emitState(run);
  }

  function effectiveEnv(task) {
    let env = {
      ...baseEnv,
      TERM: baseEnv.TERM || 'xterm-256color',
      COLORTERM: baseEnv.COLORTERM || 'truecolor',
      FORCE_COLOR: baseEnv.FORCE_COLOR || '1',
      ...(task.env || {}),
    };
    if (platform === 'win32') env = collapseCaseDuplicateKeys(env);
    for (const [name, value] of Object.entries(env)) {
      if (value === null) delete env[name];
      else if (value !== undefined) env[name] = String(value);
    }
    return env;
  }

  function spawnSpec(task, projectPath) {
    if (!fs.existsSync(task.cwd)) throw new Error(`The folder in which this task runs does not exist: ${task.cwd}. Correct “cwd” in tasks.json.`);

    // Always launch tasks through the selected login shell. Packaged desktop
    // apps inherit a minimal environment from LaunchServices, while the login
    // shell restores the user's PATH (Homebrew, nvm, pyenv, and similar).
    // Process-task executables and arguments remain individually quoted below,
    // so they do not gain shell-expression semantics.
    const profile = getShellProfile(projectPath);
    const shell = profile.path;
    const extraArgs = [...(profile.args || [])];
    let cwd = task.cwd;
    if (isWslShell(shell)) {
      extraArgs.unshift('--cd', windowsToWslPath(cwd));
      // wsl.exe itself needs a Windows cwd.
      cwd = projectPath;
    }
    if (platform === 'win32' && isPowerShell(shell)) {
      let text;
      if (task.type === 'shell') {
        text = withExitSuffix(task.executable + argsText(shell, task), { raw: true });
      } else {
        let executable = task.executable;
        if (task.type === 'process') {
          const found = findExecutable(task.executable, effectiveEnv(task), fsLike, { cwd: task.cwd });
          if (found && found.direct) return { executable: found.path, args: windowsCommandLine(task.args), cwd };
          if (found) executable = found.path;
        }
        text = withExitSuffix(commandForShell(shell, executable, task.args));
      }
      return { executable: shell, args: windowsCommandLine(shellArgs(shell, text, extraArgs, platform)), cwd };
    }
    const cmdShell = platform === 'win32' && isCmdShell(shell);
    // A shell task's text is a command already, maybe with arguments of its own.
    const start = task.type === 'shell' ? task.executable : quoteProgramForShell(shell, task.executable);
    const batch = cmdShell && cmdStartsBatch(start, effectiveEnv(task), fsLike, { cwd: task.cwd });
    const command = start + argsText(shell, task, { batch });
    if (cmdShell) return { executable: shell, args: cmdCommandLine(command), cwd };
    return { executable: shell, args: shellArgs(shell, command, extraArgs, platform), cwd };
  }

  function syncCompound(run) {
    if (!run?.virtual || run.state !== 'running' || run.orchestrationPending) return;
    const children = [...run.children].map(key => runs.get(key)).filter(Boolean);
    if (children.some(child => child.state === 'running')) return;
    run.endedAt = Date.now();
    if (run.stopRequested || children.some(child => child.state === 'stopped')) run.state = 'stopped';
    else if (children.some(child => child.state === 'failed' || (child.exitCode ?? 0) !== 0)) run.state = 'failed';
    else run.state = 'exited';
    emitState(run);
    // A task with a command that never came to it: its dependencies go their own way.
    if (run.type !== 'compound') dropDependencies(run);
    packOutput(run);
  }

  function finishRun(run, exitCode, signal) {
    // node-pty reports a program that crashed or was killed with code 0.
    if (signal) {
      exitCode = null;
      if (!run.stopRequested) run.error = `Task ended by signal ${signal}`;
    }
    const exitDescription = run.stopRequested
      ? 'Task stopped'
      : (signal ? run.error : `Task exited${exitCode == null ? '' : ` with code ${exitCode}`}`);
    appendOutput(run, `\r\n[${exitDescription}]\r\n`);
    run.endedAt = Date.now();
    run.exitCode = exitCode;
    run.signal = signal;
    run.process = null;
    run.state = run.stopRequested ? 'stopped' : (exitCode === 0 ? 'exited' : 'failed');
    emitState(run);
    if (run.resolveExit) run.resolveExit(run);
    run.resolveExit = null;
    for (const subscriberKey of run.subscribers) syncCompound(runs.get(subscriberKey));
    if (run.state !== 'running') packOutput(run); // what waited for its end may have started it again
  }

  /** From here on the run is about its own process, not about the tasks it needed. */
  function dropDependencies(run) {
    run.virtual = false;
    run.children = new Set();
    for (const other of runs.values()) other.subscribers.delete(run.key);
  }

  function spawnLeaf(run, task, { hadDependencies = false } = {}) {
    if (run.state === 'running' && run.process) return run;
    // The log already holds what the dependencies said.
    if (hadDependencies) dropDependencies(run);
    else resetRun(run);
    try {
      const spec = spawnSpec(task, run.projectPath);
      logger.info(`[task] ${task.label}: ${spec.executable} ${Array.isArray(spec.args) ? spec.args.join(' ') : spec.args}`);
      run.process = (spawnPty || defaultPty()).spawn(spec.executable, spec.args, {
        name: 'xterm-256color',
        // A resize that came while the dependencies ran went to them only.
        cols: (hadDependencies && run.cols) || 120,
        rows: (hadDependencies && run.rows) || 30,
        cwd: spec.cwd,
        env: effectiveEnv(task),
      });
    } catch (error) {
      run.error = error.message;
      appendOutput(run, `\r\nTask failed to start: ${error.message}\r\n`);
      finishRun(run, null, null);
      throw error;
    }
    run.exitPromise = new Promise(resolve => { run.resolveExit = resolve; });
    run.hasOutput = false;
    run.process.onData(data => { run.hasOutput = true; appendOutput(run, data); });
    run.process.onExit(({ exitCode, signal }) => finishRun(run, exitCode, signal));
    return run;
  }

  const NOT_STARTED = { ended: Promise.resolve(false) };

  /**
   * Starts a task after everything it depends on. The answer comes when the
   * task has been started, as { ended }: a promise of whether it then ended
   * well. A background task is not waited for. `launched` holds what this start
   * has begun, so that a task two others need runs once, as the confirmation
   * shows it.
   */
  function launchNode(node, rootRun, launched = new Map()) {
    const { label } = node.task;
    if (!launched.has(label)) launched.set(label, launchOnce(node, rootRun, launched));
    return launched.get(label);
  }

  async function launchOnce({ task, dependencies }, rootRun, launched) {
    // Stopped, or failed because another part of it could not be started.
    const over = () => rootRun.stopRequested || rootRun.state !== 'running';
    if (over()) return NOT_STARTED;
    const hasCommand = task.type !== 'compound';

    let begun = [];
    if (task.dependsOrder === 'sequence') {
      for (const dependency of dependencies) {
        if (over()) break;
        const child = await launchNode(dependency, rootRun, launched);
        begun.push(child);
        // A compound task does not wait for a step that is a compound itself,
        // and goes on whatever a step ends with.
        const wait = hasCommand || dependency.task.type !== 'compound';
        if (wait && !await child.ended && hasCommand) break;
      }
    } else {
      begun = await Promise.all(dependencies.map(dependency => launchNode(dependency, rootRun, launched)));
    }
    const failed = Promise.all(begun.map(child => child.ended))
      .then(results => dependencies.find((_dependency, index) => !results[index]) || null);
    if (!hasCommand) return { ended: task.isBackground ? Promise.resolve(true) : failed.then(dependency => !dependency) };

    const isRoot = task.label === rootRun.label;
    if (dependencies.length) {
      const dependency = await failed;
      if (over()) return NOT_STARTED;
      if (dependency) {
        const reason = `Task "${task.label}" was not started, because "${dependency.task.label}" did not finish successfully`;
        if (isRoot) rootRun.error = reason;
        appendOutput(rootRun, `\r\n[${reason}]\r\n`);
        return NOT_STARTED;
      }
    }
    const run = isRoot ? rootRun : createRun(rootRun.projectPath, task);
    if (!isRoot) {
      run.subscribers.add(rootRun.key);
      rootRun.children.add(run.key);
      if (run.state === 'running' && run.outputBuffer.length) {
        appendOutput(rootRun, run.outputBuffer.join(''));
      }
    }
    spawnLeaf(run, task, { hadDependencies: isRoot && dependencies.length > 0 });
    return { ended: task.isBackground ? Promise.resolve(true) : run.exitPromise.then(() => run.state === 'exited') };
  }

  // (a)+(c) Everything a human needs to decide, and the fingerprint that
  // decision is bound to. Never carries an env VALUE.
  function describeRun(projectPath, label, tasks) {
    const description = describeTaskRun(tasks, label);
    return { ...description, projectPath, fingerprint: taskRunFingerprint(description, tasks) };
  }

  function taskConfirmation(projectPath, label) {
    try {
      const tasks = loadTasks(projectPath, { parentPath: resolveParent(projectPath) });
      const description = describeRun(projectPath, label, tasks);
      return {
        ...description,
        trusted: isTaskTrusted(readTrust(), projectPath, label, description.fingerprint),
        error: null,
      };
    } catch (error) {
      return { projectPath, label, steps: [], fingerprint: null, trusted: false, error: error.message };
    }
  }

  function startTask(projectPath, label, runOptions = {}) {
    const existing = runs.get(taskKey(projectPath, label));
    if (existing?.state === 'running') return serializeRun(existing, true);
    let tasks;
    try {
      // Use the same source lookup as the menu, including inherited worktree tasks.
      tasks = loadTasks(projectPath, { parentPath: resolveParent(projectPath) });
      const graph = resolveTaskGraph(tasks, label);

      // (c) The gate. It sits ahead of createRun so a refused task leaves no
      // run record behind, and ahead of every spawn including a compound's
      // dependencies -- confirming "dev" confirms the whole graph it launches.
      const description = describeRun(projectPath, label, tasks);
      if (!isTaskTrusted(readTrust(), projectPath, label, description.fingerprint)) {
        if (!runOptions.confirmed) {
          return {
            projectPath,
            label,
            state: 'idle',
            running: false,
            needsConfirmation: true,
            confirmation: { ...description, trusted: false, error: null },
          };
        }
        if (runOptions.fingerprint && runOptions.fingerprint !== description.fingerprint) {
          // The file changed between the dialog and the click. Re-ask rather
          // than run something the user was never shown.
          return {
            projectPath,
            label,
            state: 'idle',
            running: false,
            needsConfirmation: true,
            confirmation: { ...description, trusted: false, error: 'The task changed since it was shown. Review it again.' },
          };
        }
        writeTrust(recordTaskTrust(readTrust(), projectPath, label, description.fingerprint));
      }

      const rootRun = createRun(projectPath, graph.task);
      // While its dependencies run, a task with a command is like a compound:
      // Stop, input and a resize are for them.
      resetRun(rootRun, { virtual: graph.task.type === 'compound' || graph.dependencies.length > 0 });
      rootRun.launch = Promise.resolve()
        .then(() => launchNode(graph, rootRun))
        .catch(error => {
          // A root spawn failure was already recorded by spawnLeaf.
          if (rootRun.state === 'failed') return;
          rootRun.error = error.message;
          appendOutput(rootRun, `\r\nTask failed: ${error.message}\r\n`);
          rootRun.state = 'failed';
          rootRun.endedAt = Date.now();
          emitState(rootRun);
        })
        .finally(() => {
          rootRun.orchestrationPending = false;
          const neverStarted = rootRun.virtual && graph.task.type !== 'compound';
          // It is over, also when a background task it needed goes on. After a
          // Stop none does: it is over when they have ended, so that a new Start
          // does not take one that is going away for one that runs.
          if (neverStarted && !rootRun.stopRequested) rootRun.children = new Set([...rootRun.children].filter(key => runs.get(key)?.state !== 'running'));
          syncCompound(rootRun);
          if (neverStarted && rootRun.state !== 'running') dropDependencies(rootRun);
        });
      return serializeRun(rootRun, true);
    } catch (error) {
      // Configuration and dependency errors happen before spawning. Retain them
      // just like process output so View log works after the menu is reopened.
      const task = tasks?.find(item => item.label === label) || { label, type: 'shell' };
      const run = createRun(projectPath, task);
      resetRun(run, { virtual: task.type === 'compound' });
      run.orchestrationPending = false;
      run.error = error.message;
      appendOutput(run, `\r\nTask failed to start: ${error.message}\r\n`);
      finishRun(run, null, null);
      return serializeRun(run, true);
    }
  }

  // killSent is the Tasks runner's own copy of the "kill once" rule of
  // pty-guard.js: a run whose kill went through takes no input and no resize
  // until it is started again (resetRun). It is not killed again either, except
  // by a Stop that comes after QUIT_WAIT_MS: from then on pty-quit.js ends a
  // program that ignored the first one.
  function endProcess(target) {
    if (!options.endQuiet || target.hasOutput) { target.process.kill(); return; }
    const { process: started } = target;
    if (!(started.pid > 0)) { // its program is still being created (pty-spawn.js)
      setTimeout(() => {
        if (target.process !== started || target.state !== 'running') return;
        try { endProcess(target); } catch (error) { logger.warn(`[task] stop ${target.label}: ${error.message}`); }
      }, 100);
      return;
    }
    options.endQuiet(started.pid, (error) => {
      if (!error || target.state !== 'running') return;
      logger.warn(`[task] stop ${target.label}: ${error.message}`);
      target.killSent = false; // a second Stop may try again
    });
  }

  function stopTask(projectPath, label) {
    const run = runs.get(taskKey(projectPath, label));
    if (!run || run.state !== 'running') return { ok: false, error: 'Task is not running' };
    run.stopRequested = true;
    run.restart = null; // a Restart that waits for the end is called off
    const targets = run.virtual ? [...run.children].map(key => runs.get(key)) : [run];
    for (const target of targets) {
      if (target?.state !== 'running') continue;
      target.stopRequested = true;
      if (target.killSent === true && Date.now() - target.killSentAt < QUIT_WAIT_MS) continue;
      try {
        if (target.process) endProcess(target);
        if (target.process) Object.assign(target, { killSent: true, killSentAt: Date.now() });
      } catch (error) { logger.warn(`[task] stop ${target.label}: ${error.message}`); }
    }
    if (!run.virtual && !run.process) {
      run.state = 'stopped';
      run.endedAt = Date.now();
    }
    if (run.virtual && !targets.some(target => target?.state === 'running')) {
      run.orchestrationPending = false;
      syncCompound(run);
    }
    emitState(run);
    return { ok: true };
  }

  function restartTask(projectPath, label, runOptions = {}) {
    const run = runs.get(taskKey(projectPath, label));
    if (run?.state === 'running') {
      // A restart re-reads tasks.json, so it goes through the same gate as a
      // start. Check it BEFORE stopping: refusing after the kill would leave a
      // running server dead and nothing put back.
      const gate = taskConfirmation(projectPath, label);
      if (gate.error) {
        return { ...serializeRun(run, true), notRestarted: `“${label}” was not restarted and goes on running, because it could not be started again. ${gate.error}` };
      }
      if (!runOptions.confirmed && !gate.trusted) {
        return { projectPath, label, state: run.state, running: true, needsConfirmation: true, confirmation: gate };
      }
      stopTask(projectPath, label);
      const restart = run.restart = {};
      const waitForExit = run.virtual
        ? Promise.all([run.launch, ...[...run.children].map(key => runs.get(key)?.exitPromise)])
        : run.exitPromise;
      Promise.resolve(waitForExit).finally(() => { if (run.restart === restart) startTask(projectPath, label, runOptions); });
      return { ok: true, restarting: true };
    }
    return startTask(projectPath, label, runOptions);
  }

  function stopAllTasks(projectPath) {
    const activeRuns = [...runs.values()]
      .filter(run => run.projectPath === projectPath && run.state === 'running')
      .sort((a, b) => Number(b.virtual) - Number(a.virtual));
    for (const run of activeRuns) {
      // Stopping a compound stops its children too; stopTask does not kill the
      // same process a second time when those child runs are visited below.
      if (run.state === 'running') stopTask(projectPath, run.label);
    }
    return { ok: true, stopped: activeRuns.length };
  }

  function sendInput(projectPath, label, data) {
    const run = runs.get(taskKey(projectPath, label));
    const targets = run?.virtual ? [...run.children].map(key => runs.get(key)) : [run];
    for (const target of targets) {
      if (target?.state !== 'running' || target.killSent === true) continue;
      try { target.process?.write(data); } catch (error) {
        if (!target.inputWarned) {
          target.inputWarned = true;
          logger.warn('[task] input ' + target.label + ': ' + error.message);
        }
      }
    }
  }

  function resize(projectPath, label, cols, rows) {
    const run = runs.get(taskKey(projectPath, label));
    if (run?.virtual) Object.assign(run, { cols: Math.max(2, cols), rows: Math.max(1, rows) });
    const targets = run?.virtual ? [...run.children].map(key => runs.get(key)) : [run];
    for (const target of targets) {
      if (target?.state !== 'running' || target.killSent === true) continue;
      try { target.process?.resize(Math.max(2, cols), Math.max(1, rows)); } catch {}
    }
  }

  function getRun(projectPath, label) {
    return serializeRun(runs.get(taskKey(projectPath, label)), true);
  }

  /** The tasks that run now. One that only starts others is not named beside them. */
  function running() {
    return [...runs.values()].filter(run => run.state === 'running' && (!run.virtual || run.children.size === 0))
      .map(({ label, projectPath }) => ({ label, projectPath }));
  }

  function ensureWatch(projectPath) {
    if (watchers.has(projectPath)) return;
    if (!fs.existsSync(projectPath)) return;
    const projectWatchers = [];
    let timer = null;
    let vscodeWatcher = null;
    const changed = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        send('project-tasks-changed', projectPath);
      }, 150);
    };
    const watch = (dir, listener) => {
      const watcher = watchFolder(dir, listener);
      dirOf.set(watcher, dir);
      // A folder that is deleted ends its watch this way too. All of them are
      // closed, and the next look at the list watches what is there.
      watcher.on('error', error => {
        logger.debug?.(`[task] watch of ${dir} ended: ${error.message}`);
        if (error.isFolderGone) {
          changed();
          // The watch on the project goes on: it says when there is a .vscode again.
          if (watcher === vscodeWatcher) {
            projectWatchers.splice(projectWatchers.indexOf(watcher), 1);
            vscodeWatcher = null;
            return;
          }
        }
        for (const open of projectWatchers.splice(0)) open.close();
        if (watchers.get(projectPath) === projectWatchers) watchers.delete(projectPath);
      });
      projectWatchers.push(watcher);
      return watcher;
    };
    const vscodeDir = path.join(projectPath, '.vscode');
    const watchVscodeDirectory = () => {
      if (vscodeWatcher || !fs.existsSync(vscodeDir)) return;
      try {
        vscodeWatcher = watch(vscodeDir, (_event, filename) => {
          if (!filename || String(filename) === 'tasks.json') changed();
        });
      } catch (error) {
        logger.debug?.(`[task] could not watch ${vscodeDir}: ${error.message}`);
      }
    };
    try {
      watch(projectPath, (event, filename) => {
        if (!filename || String(filename) === '.vscode') {
          // The folder went or came: a watch of the one before sees nothing of this one.
          if (event === 'rename' && vscodeWatcher) {
            projectWatchers.splice(projectWatchers.indexOf(vscodeWatcher), 1);
            vscodeWatcher.close();
            vscodeWatcher = null;
          }
          watchVscodeDirectory();
          changed();
        }
      });
      watchVscodeDirectory();
      const taskSource = taskFileForWorkspace(projectPath, fs.existsSync, resolveParent(projectPath));
      if (taskSource?.inherited) {
        watch(path.dirname(taskSource.filePath), (_event, filename) => {
          if (!filename || String(filename) === 'tasks.json') changed();
        });
      }
    } catch (error) {
      logger.debug?.(`[task] could not watch ${projectPath}: ${error.message}`);
    }
    watchers.set(projectPath, projectWatchers);
  }

  /**
   * Run act(), which renames or deletes the folder `top`: on Windows a watch in
   * it stands in the way (file-watch.js, without). Its projects are watched again after it.
   */
  async function without(top, act) {
    const key = (dir) => (platform === 'win32' ? dir.toLowerCase() : dir);
    const inside = (dir) => key(dir) === key(top) || key(dir).startsWith(key(top + path.sep));
    const held = [...watchers].filter(([, open]) => open.some(watcher => inside(dirOf.get(watcher)))).map(([projectPath]) => projectPath);
    for (const projectPath of held) {
      for (const watcher of watchers.get(projectPath)?.splice(0) || []) watcher.close();
      watchers.delete(projectPath);
    }
    try { return await act(); } finally {
      for (const projectPath of held) ensureWatch(projectPath);
    }
  }

  /**
   * The rows of tasks that run but are not in the list: taken out of the file,
   * renamed, on another branch, or the file cannot be read. Without a row
   * nobody could stop them.
   */
  function leftRunning(projectPath, tasks) {
    const listed = new Set(tasks.map(task => task.label));
    return [...runs.values()]
      .filter(run => run.projectPath === projectPath && run.state === 'running' && !listed.has(run.label))
      .map(run => ({
        label: run.label, type: run.type, supported: false, detail: '', commandLine: '',
        error: 'It runs, but is no longer in tasks.json. You can stop it here.',
        run: serializeRun(run),
      }));
  }

  function listTasks(projectPath) {
    ensureWatch(projectPath);
    const parentPath = resolveParent(projectPath);
    const taskSource = taskFileForWorkspace(projectPath, fs.existsSync, parentPath);
    try {
      const tasks = loadTasks(projectPath, { parentPath });
      const trust = readTrust();
      return {
        tasks: [...tasks.map(task => {
          let fingerprint = null;
          // An unsupported or cyclic task has no runnable graph; it cannot be
          // trusted and does not need to be, because it will never spawn.
          try { fingerprint = describeRun(projectPath, task.label, tasks).fingerprint; } catch {}
          return {
            ...task,
            taskSource,
            // (a) commandLine / cwd / envFile / envKeys stay ON the row: the
            // popover has to show what runs without a second round trip.
            // `env` does not -- its values can be secrets from the project's
            // own .env, and the renderer has no use for them.
            env: undefined,
            fingerprint,
            trusted: isTaskTrusted(trust, projectPath, task.label, fingerprint),
            run: serializeRun(runs.get(taskKey(projectPath, task.label))),
          };
        }), ...leftRunning(projectPath, tasks)],
        error: null,
        hasTaskFile: !!taskSource,
      };
    } catch (error) {
      const running = leftRunning(projectPath, []);
      for (const row of running) row.error = 'It runs. It can be started again once tasks.json can be read.';
      return { tasks: running, error: error.message, hasTaskFile: !!taskSource };
    }
  }

  function listTasksForProjects(projectPaths) {
    return Object.fromEntries(projectPaths.map(projectPath => [projectPath, listTasks(projectPath)]));
  }

  function shutdown() {
    for (const run of runs.values()) {
      // Nothing that waits for one of these may start now.
      if (run.state === 'running') run.stopRequested = true;
      run.restart = null;
      if (run.state === 'running' && run.process) {
        try { run.process.kill(); } catch {}
      }
    }
    for (const projectWatchers of watchers.values()) {
      for (const watcher of projectWatchers) watcher.close();
    }
    watchers.clear();
  }

  return {
    getRun,
    getTaskConfirmation: taskConfirmation,
    listTasks,
    listTasksForProjects,
    resize,
    restartTask,
    running,
    sendInput,
    shutdown,
    startTask,
    stopAllTasks,
    stopTask,
    without,
  };
}

module.exports = { createTaskManager };
