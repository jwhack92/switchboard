'use strict';
// claude-once.js: one question to Claude in a process of its own, which ends with the answer. Nothing of one
// question can come into another, and there is never a second process: the next question waits until the
// program of the last one has ended, not only until it has answered.
//
// It has no tools, reads no notes of the user and writes no transcript, and it runs in an empty folder of the app.

const os = require('os');
const { StringDecoder } = require('string_decoder');
const { flagsFor, asInput, troubleOf, createSpent } = require('./own-claude');
const { messageWords } = require('./values');

const LONGEST_MS = 60_000;
const GOES_MS = 3000;                  // it ends by itself after its answer, for nothing more is written to it
const LAST_MS = 2000;                  // another program can hold its output open
const AGAIN_MS = 5000;                 // until one that did not end is ended once more, then twice as long each time
const MOST_AGAIN_MS = 60 * 60_000;
const MOST_OUTPUT = 2 * 1024 * 1024;

const argsFor = (model, rules) => [
  ...flagsFor({ model, effort: 'low', rules }),
  '--tools', '', // any number of names can follow it, so it is the last
];
// Without these the CLAUDE.md files of the user would go into every one of these runs.
const WITHOUT_NOTES = { CLAUDE_CODE_DISABLE_CLAUDE_MDS: '1', CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' };

/**
 * launch(args), spawn, env, record, end(child), forget(pid), haltedNow   as in ask-notes-answer.js
 * tag        the name of the process in the registry of running programs
 * folder()   the empty folder, made when it is not there; a promise
 * used(spent)   once for every process that ran, for own-use.js
 */
function createOnce({
  tag, launch, spawn, env, record, folder, end, forget, haltedNow, log, used = () => {},
  setPriority = os.setPriority, later = setTimeout, longestMs = LONGEST_MS,
}) {
  let run = null; // { child, resolve, answer, isUp, ... } until its process has ended
  let isStarting = false;
  let stops = 0;  // a stop while it is being started

  const timer = (fn, ms) => { const one = later(fn, ms); one?.unref?.(); return one; };

  /** Tried until it has ended: nothing else is asked as long as it runs. */
  function endChild(mine) {
    if (!mine.isUp || mine.isEnding) return; // else as soon as it is there
    mine.isEnding = true;
    tryToEnd(mine, AGAIN_MS);
  }

  function tryToEnd(mine, waitMs) {
    mine.again = timer(() => tryToEnd(mine, Math.min(waitMs * 2, MOST_AGAIN_MS)), waitMs);
    try { end(mine.child); } catch (err) { log.warn(`[${tag}] pid ${mine.child.pid} could not be ended: ${err.code || err.name}`); }
  }

  /** What becomes of the question. Told when the process has ended. */
  function decide(mine, answer) {
    if (mine.answer) return;
    mine.answer = answer;
    clearTimeout(mine.longest);
    if (answer.error && !mine.result) endChild(mine); else mine.goes = timer(() => endChild(mine), GOES_MS);
  }

  function gone(mine, answer) {
    if (run !== mine) return;
    run = null;
    clearTimeout(mine.longest);
    clearTimeout(mine.goes);
    clearTimeout(mine.again);
    // One that was ended here had begun with what was sent, and says nothing of it before its answer.
    if (mine.isSent) used(mine.result || mine.spent.lost(mine.isEnding ? mine.sent : 0));
    mine.resolve(mine.answer || answer);
  }

  function hear(mine, event) {
    mine.spent.heard(event);
    if (event.type === 'assistant') {
      mine.error = event.error || mine.error;
      mine.words += messageWords(event.message?.content);
    } else if (event.type === 'result') {
      mine.result ||= mine.spent.result(event); // also of one that comes too late: it was paid
      const words = (mine.words || (typeof event.result === 'string' ? event.result : '')).trim();
      if (event.is_error) decide(mine, { error: 'refused', ...troubleOf(words, mine.error) });
      else decide(mine, words ? { text: words } : { error: 'empty' });
    }
  }

  function read(mine, piece) {
    if (mine.isFull) return;
    mine.buffer += piece;
    for (let at; (at = mine.buffer.indexOf('\n')) >= 0;) {
      const line = mine.buffer.slice(0, at);
      mine.buffer = mine.buffer.slice(at + 1);
      let event = null;
      try { event = JSON.parse(line); } catch { continue; }
      if (event && typeof event === 'object') hear(mine, event);
    }
    if (mine.buffer.length > MOST_OUTPUT) { Object.assign(mine, { isFull: true, buffer: '' }); decide(mine, { error: 'too much' }); }
  }

  /**
   * { model, rules, message } → { text }, or { error, isLimit, isLogin }. error 'stopped': nobody wants it any more,
   * or all starts are stopped. Null when another one runs.
   */
  async function ask({ model, rules, message }) {
    if (run || isStarting) return null;
    if (haltedNow()) return { error: 'stopped' };
    isStarting = true;
    const at = stops;
    let cwd;
    try { cwd = await folder(); } catch (err) { log.warn(`[${tag}] no folder: ${err.code || err.name}`); return { error: 'start' }; } finally { isStarting = false; }
    if (stops !== at || haltedNow()) return { error: 'stopped' };
    const plan = launch(argsFor(model, rules));
    if (plan.error) return { error: 'start' };
    return new Promise((resolve) => {
      const child = spawn(plan.file, plan.args, {
        cwd, env: { ...env, ...WITHOUT_NOTES, FORCE_COLOR: '0' }, stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true, windowsVerbatimArguments: !!plan.verbatim,
        record: { ...record, cwd, tag, cmdlineNeedle: 'claude' },
      });
      const mine = run = { child, resolve, answer: null, isUp: false, isEnding: false, isSent: false, isFull: false, sent: rules.length + message.length, buffer: '', words: '', result: null, spent: createSpent(model) };
      const over = () => gone(mine, { error: haltedNow() ? 'stopped' : 'died' });
      mine.longest = timer(() => decide(mine, { error: 'long' }), longestMs);
      child.on('spawn', () => {
        mine.isUp = true;
        // A stop that came while it was being started did not find it.
        if (haltedNow()) decide(mine, { error: 'stopped' });
        if (mine.answer) { endChild(mine); return; }
        try { setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* it has ended already, or may not */ }
        mine.isSent = true;
        child.stdin.end(asInput(message));
      });
      child.on('error', (err) => {
        log.warn(`[${tag}] the process: ${err.code || err.name}`);
        if (!mine.isUp) gone(mine, { error: 'start' }); // else its end is told by 'exit'
      });
      child.on('exit', () => {
        forget(child.pid);
        clearTimeout(mine.goes);
        clearTimeout(mine.again);
        mine.goes = timer(over, LAST_MS);
      });
      child.on('close', over); // after the last of its output, which can come later than its end
      child.stdin.on('error', () => {}); // it has ended, which 'exit' tells
      const utf8 = new StringDecoder('utf8'); // a letter can be cut in two by the pipe
      child.stdout.on('data', (piece) => read(mine, utf8.write(piece)));
      child.stderr.on('data', () => {}); // read, or it would wait; what it says can have words of the session
    });
  }

  return {
    ask,
    stop() { stops += 1; if (run) decide(run, { error: 'stopped' }); },
    isBusy: () => !!run || isStarting,
  };
}

module.exports = { createOnce, argsFor, LONGEST_MS, GOES_MS, LAST_MS, AGAIN_MS };
