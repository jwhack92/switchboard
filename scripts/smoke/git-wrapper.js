'use strict';

// A git, first in PATH, that takes most of a second before it runs the real one, as on a
// computer whose security scanner looks at each program that starts. For slow-git.js; Linux only.
//
//   const gits = slowGit({ dir, bin, real, seconds })
//   gits.on(), gits.off()      it begins fast: a check makes its repositories first
//   gits.calls()               [{ from, to, cwd, args, asked }], in ms; to: null while it runs
//   gits.env                   for the app: its main process then says of each call who asked
//
// Loaded by the app itself (NODE_OPTIONS --require) this file puts the functions that asked for a git
// into the environment of that git, and changes nothing else.

const fs = require('fs');
const path = require('path');

const ASKED = 'SMOKE_GIT_ASKED';
/** Between who asked and git: their names say nothing. */
const BETWEEN = /[\\/](?:git|git-off-main|git-place|git-filters|git-lfs-store|git-wrapper)\.js$/;

const script = (real, dir, seconds) => `#!/bin/bash
read -r is_on < '${dir}/on'
if [ "$is_on" = 1 ]; then
  args="$*"; args="\${args//[$'\\n\\t']/ }"
  printf '+\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$$" "$EPOCHREALTIME" "$PWD" "$${ASKED}" "\${args:0:1500}" >> '${dir}/log'
  sleep ${seconds}
  '${real}' "$@"
  code=$?
  printf -- '-\\t%s\\t%s\\n' "$$" "$EPOCHREALTIME" >> '${dir}/log'
  exit $code
fi
exec '${real}' "$@"
`;

function slowGit({ dir, bin, real, seconds = 0.8 }) {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'log');
  const turn = (value) => fs.writeFileSync(path.join(dir, 'on'), `${value}\n`);
  fs.writeFileSync(file, '');
  turn(0);
  fs.writeFileSync(path.join(bin, 'git'), script(real, dir, seconds), { mode: 0o755 });
  return {
    env: { NODE_OPTIONS: `--require ${__filename}` },
    on: () => turn(1),
    off: () => turn(0),
    calls: () => parseCalls(fs.readFileSync(file, 'utf8')),
  };
}

function parseCalls(text) {
  const calls = [];
  const open = new Map(); // pid → its call: a number can come again
  for (const line of text.split('\n')) {
    const [sign, pid, at, cwd, asked, args] = line.split('\t');
    if (sign === '+' && args !== undefined) {
      const call = { from: Number(at) * 1000, to: null, cwd, asked, args: plainArgs(args) };
      open.set(pid, call);
      calls.push(call);
    } else if (sign === '-' && open.has(pid)) {
      open.get(pid).to = Number(at) * 1000;
      open.delete(pid);
    }
  }
  return calls;
}

/** Without what stands before every look (GLOBAL_ARGS in git.js). */
const plainArgs = (args) => args.replace(/^--no-pager --literal-pathspecs /, '').replace(/(^| )-c \S*=\S*(?= |$)/g, '').trim();

/**
 * How calls follow each other: { count, atOnce, steps }. atOnce: the most at the same time. steps: the longest
 * row of calls of which each began after the one before had ended: so many times somebody waits for a start of git.
 */
function shapeOf(calls) {
  const sorted = [...calls].sort((a, b) => a.from - b.from);
  const steps = [];
  let atOnce = 0;
  sorted.forEach((call, i) => {
    const before = sorted.slice(0, i);
    steps.push(1 + Math.max(0, ...before.map((one, n) => (one.to !== null && one.to <= call.from ? steps[n] : 0))));
    atOnce = Math.max(atOnce, 1 + before.filter((one) => one.to === null || one.to > call.from).length);
  });
  return { count: calls.length, atOnce, steps: Math.max(0, ...steps) };
}

/** "git-land:look < git-land-ipc:look": the innermost functions that are not only on the way to git. */
function whoAsked(stack) {
  const found = [];
  for (const line of stack.split('\n').slice(1)) {
    const [, name = '', file] = /at (?:async )?(?:(\S+).*?\()?(?:file:\/\/)?(\/[^():]+\.js):\d+/.exec(line) || [];
    if (!file || file.includes('node_modules') || BETWEEN.test(file)) continue;
    const own = name.replace(/^(?:Object|async)\.?/, '');
    if (!own || ['read', 'text', '<anonymous>'].includes(own)) continue; // on the way, too
    const text = `${path.basename(file, '.js')}:${own}`;
    if (found.at(-1) !== text) found.push(text);
    if (found.length === 3) break;
  }
  return found.join(' < ') || 'git';
}

function watchApp() {
  const Module = require('module');
  const load = Module._load;
  let watched = null;
  Module._load = function loadWatched(request, ...rest) {
    const loaded = load.call(this, request, ...rest);
    if (watched || !/(?:^|\/)git-off-main$/.test(request)) return loaded;
    watched = loaded;
    const { runGit } = loaded;
    loaded.runGit = (file, args, options, ...more) => {
      const was = Error.stackTraceLimit;
      Error.stackTraceLimit = 40;
      const { stack } = new Error();
      Error.stackTraceLimit = was;
      return runGit(file, args, { ...options, vars: { ...options.vars, [ASKED]: whoAsked(stack) } }, ...more);
    };
    return loaded;
  };
}

module.exports = { slowGit, parseCalls, shapeOf, whoAsked };

if (process.type === 'browser' && process.env.NODE_OPTIONS?.includes(__filename) && require('worker_threads').isMainThread) watchApp();
