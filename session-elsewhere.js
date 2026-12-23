'use strict';
// Sessions that run in another program: a terminal of the user's, an editor, or
// the background service of Claude Code (claude --bg). Opened here as well, two
// programs would write one transcript.
//
// Claude Code keeps a file per process, ~/.claude/sessions/<pid>.json, and it
// stays behind when the process is killed. Its number is given out again then.
// So a file counts only while its process exists and is the one that wrote it:
// a process that got the number later has started after the time in the file.
//
// Nothing polls. The rows are told when cli-status.js has read the files anyway,
// and a click reads them once more.

const fsReal = require('fs');
const path = require('path');
const { createProcessSampler } = require('./process-sampler');
const { statusOf, inBackground } = require('./cli-status');

const FILE = /^([1-9]\d*)\.json$/;
const CLOCK_SLACK_MS = 1000; // the two times are read by two programs
const SAMPLE_WITHIN_MS = 6000; // the first PowerShell of a day can take some seconds
const ANSWER_WITHIN_MS = 10000;  // claude agents
const ENDS_TRIES = 15; // a busy computer takes its time to end one
const LOOK_AGAIN_MS = [15000, 30000, 60000, 120000, 300000]; // after a process list that did not come
const ENDS_WITHIN_MS = 1000;    // a program after its terminal
const HELD_MS = 50;           // Windows: a scanner holds a file that was just written; or it is half written
const HELD_TRIES = 6;
const TOGETHER_MS = 100;       // several files change at once

/** True, false, or null when it cannot be told: whether the process with this pid wrote a file at startedAt. */
function isSameProcess(sample, pid, startedAt) {
  const row = sample.rows.find((r) => r.pid === pid);
  if (!row) return false;
  return row.startMs === null ? null : row.startMs <= startedAt + sample.slackMs + CLOCK_SLACK_MS;
}

/** The short id in what `claude agents --json` printed, or null. A shell's start file may have printed something before it. */
function backgroundId(text, sessionId) {
  for (let at = text.indexOf('['); at !== -1; at = text.indexOf('[', at + 1)) {
    let list = null;
    try { list = JSON.parse(text.slice(at, text.lastIndexOf(']') + 1)); } catch { continue; }
    if (!Array.isArray(list)) continue;
    const entry = list.find((e) => e && e.sessionId === sessionId && e.kind === 'background');
    // It goes on a command line, so it must not read as an option.
    return entry && typeof entry.id === 'string' && /^[A-Za-z0-9][\w-]{2,63}$/.test(entry.id) ? entry.id : null;
  }
  return null;
}

/**
 * dir                the folder with the files
 * outsiders()        [[pid, what its file says]] of the files that belong to no terminal here (cli-status.js)
 * wasHere(pid, startedAt)   whether that process had a terminal here, which has ended
 * runsHere(id)       whether a terminal of this app runs the session
 * askAgents()        a promise of what `claude agents --json` prints (askClaude)
 * onChange(list)     what snapshot() answers has changed
 */
function createSessionElsewhere({
  dir, outsiders, wasHere = () => false, runsHere, askAgents, onChange, log,
  fs = fsReal, kill = (pid, signal) => process.kill(pid, signal), createSampler = createProcessSampler, setTimeout: later = setTimeout,
}) {
  const verdicts = new Map();  // 'pid startedAt' → what isSameProcess said
  const attachIds = new Map(); // session id → the short id, since the last question
  let shown = {};
  let timer = null;
  let running = false;
  let again = false;

  const keyOf = ({ pid, startedAt }) => `${pid} ${startedAt}`;
  const exists = ({ pid }) => {
    try { kill(pid, 0); return true; } catch (err) { return err.code === 'EPERM'; }
  };

  /** One process list for all of them. A new sampler each time: it answers one question at a time. */
  async function verify(files) {
    const sampler = createSampler();
    const tooLong = later(() => sampler.stop(), SAMPLE_WITHIN_MS);
    try {
      const sample = await sampler.sample();
      for (const file of files) verdicts.set(keyOf(file), isSameProcess(sample, file.pid, file.startedAt));
      lost = 0;
    } catch (err) {
      log.warn(`[elsewhere] no process list: ${err.message}`);
      // Not known, and so asked again: kept as an answer, the row would never get its mark.
      for (const file of files) verdicts.delete(keyOf(file));
      lookAgain();
    } finally {
      clearTimeout(tooLong);
      sampler.stop();
    }
  }

  let lost = 0;
  let rests = false; // each list costs a PowerShell: until then no change of a file starts another
  function lookAgain() {
    const ms = LOOK_AGAIN_MS[Math.min(lost, LOOK_AGAIN_MS.length - 1)];
    const isLast = ++lost > LOOK_AGAIN_MS.length;
    rests = true;
    later(() => { rests = false; if (!isLast) changed(); }, ms)?.unref?.();
  }

  async function look() {
    if (running) { again = true; return; }
    running = true;
    try {
      do {
        again = false;
        const files = outsiders().map(([pid, data]) => describe(pid, data)).filter((file) => file && exists(file));
        const known = new Set(files.map(keyOf));
        for (const key of verdicts.keys()) if (!known.has(key)) verdicts.delete(key);
        const unknown = files.filter((file) => !verdicts.has(keyOf(file)));
        if (unknown.length && !rests) await verify(unknown);
        const next = {};
        for (const file of files) {
          if (verdicts.get(keyOf(file)) === true) next[file.sessionId] = both(next[file.sessionId], file);
        }
        if (JSON.stringify(next) === JSON.stringify(shown)) continue;
        shown = next;
        onChange(shown);
      } while (again);
    } finally { running = false; }
  }

  function changed() {
    if (timer) return;
    timer = later(() => { timer = null; look().catch((err) => log.error('[elsewhere]', err)); }, TOGETHER_MS);
    timer.unref?.();
  }

  /** The files of all sessions as they are now. */
  async function filesNow() {
    let names = [];
    try { names = await fs.promises.readdir(dir); } catch { return []; } // no Claude has run yet
    const read = await Promise.all(names.filter((name) => FILE.test(name)).map(async (name) => {
      const pid = Number(FILE.exec(name)[1]);
      for (let tries = 1; ; tries++) {
        try { return describe(pid, JSON.parse(await fs.promises.readFile(path.join(dir, name), 'utf8'))); } catch (err) {
          if (err.code === 'ENOENT') return null;
          // What it said when it was last read counts: "nobody has it" could give a transcript two writers.
          if (tries === HELD_TRIES) return describe(pid, outsiders().find(([other]) => Number(other) === pid)?.[1]);
        }
        await new Promise((resolve) => { later(resolve, HELD_MS); });
      }
    }));
    return read.filter(Boolean);
  }
  const filesOf = async (sessionId) => (await filesNow()).filter((file) => file.sessionId === sessionId);

  /** A set of the sessions that a program may have open now, here or elsewhere. Also right before anybody watches; one too many when a pid was given out again. */
  const maybeOpen = async () => new Set((await filesNow()).filter(exists).map((file) => file.sessionId));

  /**
   * At a click. Null: open it. Else { background, canAttach }: another program runs it.
   * A process that exists but cannot be looked at counts as one: a needless
   * question costs less than a transcript with two writers.
   */
  async function check(sessionId) {
    attachIds.delete(sessionId);
    if (runsHere(sessionId)) return null;
    let files = (await filesOf(sessionId)).filter(exists);
    // Stopped here and clicked again at once: it is about to go.
    for (let i = 0; i < ENDS_TRIES && files.some((file) => wasHere(file.pid, file.startedAt)); i++) {
      await new Promise((resolve) => { later(resolve, ENDS_WITHIN_MS); });
      files = files.filter(exists);
    }
    if (files.length) await verify(files);
    const live = files.filter((file) => verdicts.get(keyOf(file)) !== false);
    changed(); // the row may still say what was true earlier
    if (!live.length) return null;
    const background = live.some((file) => file.background);
    if (background) {
      try {
        const id = backgroundId(await askAgents(), sessionId);
        if (id) attachIds.set(sessionId, id);
      } catch (err) { log.warn(`[elsewhere] claude agents did not answer: ${err.message}`); }
    }
    log.info(`[elsewhere] session=${sessionId} runs in pid ${live.map((file) => file.pid).join(', ')}${background ? ', in the background' : ''}`);
    return { background, canAttach: attachIds.has(sessionId) };
  }

  return { check, changed, maybeOpen, snapshot: () => shown, attachId: (sessionId) => attachIds.get(sessionId) || null };
}

/** What the row is told: { background, state }. state is 'busy' or 'waiting', and only there for one in the background: nobody may have it in view. */
function both(entry, { background, status }) {
  const states = background ? [entry?.state, status] : [entry?.state];
  const state = ['waiting', 'busy'].find((s) => states.includes(s));
  return { background: background || !!entry?.background, ...(state && { state }) };
}

/** What counts of a status file, or null when it says too little to go by. */
function describe(pid, data) {
  if (!data || typeof data.sessionId !== 'string' || !Number.isFinite(data.startedAt)) return null;
  return { pid, sessionId: data.sessionId, startedAt: data.startedAt, background: inBackground(data), status: statusOf(data) };
}

/** What a claude command prints. plan: from planLaunch, target 'child'. It never gets a terminal, so it cannot ask. */
function askClaude(plan, { env, cwd, execFile = require('child_process').execFile }) {
  return new Promise((resolve, reject) => {
    if (plan.how === 'none') { reject(new Error(plan.error)); return; }
    const child = execFile(plan.file, plan.args, {
      cwd, env, timeout: ANSWER_WITHIN_MS, windowsHide: true, windowsVerbatimArguments: !!plan.verbatim, maxBuffer: 4 * 1024 * 1024,
    }, (err, stdout) => { if (err) reject(err); else resolve(String(stdout)); });
    child.stdin?.end();
  });
}

module.exports = { createSessionElsewhere, askClaude, describe, isSameProcess, backgroundId };
