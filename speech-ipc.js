// Main-process half of spoken output: reading what Claude said, and condensing
// it to fit a spoken window.
//
// Deliberately required AFTER main.js:59 so it stays outside electron-reloader's
// main-process snapshot. The cost of that is real and worth stating: editing
// THIS file reloads the renderer (only when hot reload is on,
// SWITCHBOARD_HOT_RELOAD=1) but leaves the old main-process copy running,
// so changes here need a manual restart to take effect.

const { ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { StringDecoder } = require('string_decoder');
const { spawn } = require('./spawn-off-main');
const { scanLines } = require('./jsonl-scan');
const speechText = require('./public/speech-text');
const { createSpent } = require('./own-claude');

// A summary is a few hundred tokens of Haiku. If it has not answered by now
// something is wrong, and a spoken summary that arrives a minute late is worse
// than none — the terminal has moved on.
const SUMMARY_TIMEOUT_MS = 45_000;
const MAX_INPUT_CHARS = 60_000;   // ~15k tokens; longer replies are truncated for the prompt only

// The main process reads it, and every window waits meanwhile. A longer turn is read from its later part.
const MAX_TURN_BYTES = 8 * 1024 * 1024;

let log, cleanEnv, PROJECTS_DIR, getCachedFolder, driverStore, custody, planClaude, used = () => {};

function resolveClaudeBin() {
  // Windows installs it as claude.exe; libuv's PATH search handles PATHEXT, but
  // resolving explicitly avoids depending on that and on the shell.
  const candidates = [];
  const home = os.homedir();
  candidates.push(path.join(home, '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude'));
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    candidates.push(path.join(dir, process.platform === 'win32' ? 'claude.exe' : 'claude'));
  }
  for (const c of candidates) {
    try { if (fs.statSync(c).isFile()) return c; } catch {}
  }
  return 'claude';   // let the OS try
}

function transcriptPath(sessionId) {
  if (!sessionId || typeof sessionId !== 'string') return null;
  const folder = getCachedFolder(sessionId);
  if (!folder) return null;
  return path.join(PROJECTS_DIR, folder, sessionId + '.jsonl');
}

/** Something the user (or a finished task) said, which begins a turn: not the result of a tool, not a hook's note. */
function beginsTurn(entry) {
  if (!entry || entry.type !== 'user' || entry.isMeta || entry.isSidechain) return false;
  const content = entry.message && entry.message.content;
  return typeof content === 'string'
    || (Array.isArray(content) && content.length > 0 && !content.some((block) => block && block.type === 'tool_result'));
}

/**
 * The assistant text of the last turn, as far as it was appended since `sinceBytes`.
 *
 * Only the last turn: the offset stands still while a session is muted, in the
 * background or the voice is off, and what it said then is old by now.
 *
 * The baseline case matters more than it looks: called with no offset, this
 * returns the CURRENT size and no text, rather than everything from byte zero.
 * Without that, the first thing spoken after enabling the feature would be the
 * session's entire history.
 */
function newTextSince(sessionId, sinceBytes) {
  const file = transcriptPath(sessionId);
  if (!file) return { error: 'unknown-session', text: '', bytes: 0 };

  let size;
  try { size = fs.statSync(file).size; } catch { return { error: 'no-transcript', text: '', bytes: 0 }; }

  const resumable = Number.isSafeInteger(sinceBytes) && sinceBytes >= 0 && sinceBytes <= size;
  if (!resumable) return { text: '', bytes: size, baseline: true };
  if (sinceBytes === size) return { text: '', bytes: size };

  let entries = [];
  let consumed = sinceBytes;
  try {
    // Starting inside a line is fine: what is left of it is no JSON.
    const r = scanLines(file, Math.max(sinceBytes, size - MAX_TURN_BYTES), (line) => {
      let entry;
      try { entry = JSON.parse(line); } catch { return; }
      if (beginsTurn(entry)) entries = []; // what came before is an older reply
      else if (entry && !entry.isSidechain) entries.push(entry);
    }, size);
    // Up to the last whole line. A partial one behind it is a write caught
    // mid-flush, and is read on the next pass.
    consumed = r.consumed;
  } catch (err) {
    return { error: String(err && err.message || err), text: '', bytes: sinceBytes };
  }

  return { text: speechText.extractSpeakable(entries), bytes: consumed };
}

function buildPrompt(text, maxWords) {
  const body = text.length > MAX_INPUT_CHARS ? text.slice(0, MAX_INPUT_CHARS) : text;
  return [
    `Condense the assistant reply below into at most ${maxWords} words, to be read aloud.`,
    '',
    'Rules: plain spoken prose. No markdown, no lists, no code, no file paths, no',
    'preamble, no sign-off. Say what was done or decided and why it matters. Output',
    'only the summary text.',
    '',
    '--- REPLY ---',
    body,
  ].join('\n');
}

// --- The warm summarizer -------------------------------------------------
//
// `claude -p` boots a whole session per call, which measured 7-12s and left
// speech trailing the screen badly. One process fed over stream-json answers in
// about 1.5s after the first turn.
//
// The flag set below is not tuning, it is load-bearing. Given "Remember the
// number 7" an unrestricted process replied "I'll save that to memory for
// future reference" and wrote two real files under the user's memory directory.
// The text being summarised is a Claude reply this feature does not control, so
// the summarizer gets no tools at all. The locked-down set also happens to be
// faster (4.8s vs 8.3s cold) and cheaper, because no tool schemas ship.
//
// --verbose is mandatory: --output-format stream-json errors without it.
// --allowed-tools goes last because it is variadic and would otherwise swallow
// whichever flag followed it.
const MODEL = 'claude-haiku-4-5';
const WARM_ARGS = [
  '-p', '--model', MODEL,
  '--input-format', 'stream-json',
  '--output-format', 'stream-json',
  '--verbose',
  '--no-session-persistence',
  '--restricted',
  '--strict-mcp-config',
  '--disable-slash-commands',
  '--allowed-tools', '',
];

// Context accumulates across turns, and /clear does not reset it — verified.
// Restarting is the only way to bound the growth.
const RECYCLE_AFTER = 20;
const IDLE_SHUTDOWN_MS = 10 * 60_000;
const MAX_CONSECUTIVE_FAILURES = 3;
// The network comes back, a login is done: then it is tried once more.
const RETRY_AFTER_MS = 10 * 60_000;

class WarmSummarizer {
  constructor() {
    this.child = null;
    this.starting = null;             // the promise of start(), until there is a child or a reason
    this.unwanted = null;             // why the one that is being started is to be ended at once
    this.turns = 0;
    this.buf = '';
    this.pending = null;              // { resolve, timer, text }
    this.tail = Promise.resolve();    // serializes turns: one conversation, one at a time
    this.idleTimer = null;
    this.failures = 0;
    this.lastTryAt = 0;
  }

  isRunning() { return !!this.child; }

  /** { ok } or { ok: false, error }, or a promise of it: nothing waits here while the program is started. */
  start() {
    if (this.child) return { ok: true };
    if (this.starting) { this.unwanted = null; return this.starting; }

    const gate = driverStore.isHalted();
    if (gate.halted) {
      driverStore.appendEvent('SPAWN_VETOED', { name: 'speech-summary', reason: gate.reason });
      log.warn(`[speech] warm start vetoed — global stop in force: ${gate.reason}`);
      return { ok: false, error: 'halted', reason: gate.reason };
    }

    let plan = { file: resolveClaudeBin(), args: WARM_ARGS };
    // On Windows npm installs a claude.cmd, which cannot be started as a program.
    if (plan.file === 'claude' && planClaude) plan = planClaude(WARM_ARGS);
    if (plan.how === 'none') {
      this.failures++;
      log.error('[speech] warm summarizer could not start:', plan.error);
      return { ok: false, error: 'spawn-failed', detail: plan.error };
    }
    const child = spawn(plan.file, plan.args, {
      windowsVerbatimArguments: !!plan.verbatim,
      cwd: os.homedir(),
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...cleanEnv, FORCE_COLOR: '0' },
      windowsHide: true,
      // A long-lived child that is not in the registry cannot be reaped or halted, which would
      // make the kill switch cosmetic for this feature. One that cannot be recorded is ended.
      record: { dir: driverStore.paths().dir, cwd: os.homedir(), tag: 'speech-summary-warm', cmdlineNeedle: 'claude' },
    });
    this.unwanted = null;
    this.starting = new Promise((resolve) => {
      const over = (answer) => { this.starting = null; resolve(answer); };
      const failed = (err) => {
        this.failures++;
        log.error('[speech] warm summarizer could not start:', err.message);
        over({ ok: false, error: err.code === 'NOT_RECORDED' ? 'custody-failed' : 'spawn-failed' });
      };
      // Before 'spawn' it says that there is no process.
      child.once('error', failed);
      child.once('spawn', () => {
        child.off('error', failed);
        over(this._begun(child));
      });
    });
    return this.starting;
  }

  /** It runs. */
  _begun(child) {
    // Stopped while it was being started. The global stop did not find it in the registry then.
    const gate = driverStore.isHalted();
    if (this.unwanted || gate.halted) {
      log.info(`[speech] warm summarizer not wanted any more (${this.unwanted || 'halted'}), pid ${child.pid}`);
      child.on('error', () => {});
      child.stdin.on('error', () => {});
      custody.endChild(child);
      return gate.halted ? { ok: false, error: 'halted', reason: gate.reason } : { ok: false, error: 'stopped', detail: this.unwanted };
    }

    this.child = child;
    this.spent = createSpent(MODEL); // for own-use.js
    this.turns = 0;
    this.buf = '';
    log.info(`[speech] warm summarizer started, pid ${child.pid}`);

    // A process that was stopped says its last words, and ends, after the next
    // one was started: only the present one may answer or end a turn.
    const ifPresent = (run) => (arg) => { if (this.child === child) run(arg); };
    const utf8 = new StringDecoder('utf8'); // a letter can be cut in two by the pipe
    child.stdout.on('data', ifPresent((d) => this._consume(utf8.write(d))));
    child.stderr.on('data', (d) => {
      const t = d.toString().trim();
      if (t) log.warn(`[speech] warm stderr: ${t.slice(0, 200)}`);
    });
    child.on('error', ifPresent((err) => this._died('process-error: ' + (err && err.message))));
    child.on('exit', ifPresent((code) => this._died('exited with code ' + code)));
    // A write to a program that has just ended fails here, not in write(). Unheard it would end the app.
    child.stdin.on('error', (err) => log.warn('[speech] warm summarizer takes no more input:', err.message));

    this._touchIdle();
    return { ok: true };
  }

  /** Tear down, for any reason. Safe when nothing is running. */
  stop(reason) {
    clearTimeout(this.idleTimer);
    this.idleTimer = null;
    if (this.starting) this.unwanted = reason;
    const child = this.child;
    this.child = null;
    this.buf = '';
    // Nobody answers it any more.
    const p = this.pending;
    this.pending = null;
    if (p) { clearTimeout(p.timer); used(this.spent.lost(p.sent, p.text.length)); p.resolve({ error: 'stopped', detail: reason }); }
    if (!child) return;
    log.info(`[speech] warm summarizer stopping (${reason}), pid ${child.pid}`);
    try { custody.endChild(child); } catch (err) { log.warn(`[speech] pid ${child.pid} could not be ended:`, err.message); }
  }

  /** The child went away on its own: fail the turn in flight. The next request
   *  starts a fresh process. */
  _died(why) {
    const child = this.child;
    this.child = null;
    try { custody.unregister(child.pid); } catch {}
    const p = this.pending;
    this.pending = null;
    if (p) {
      clearTimeout(p.timer);
      used(this.spent.lost(driverStore.isHalted().halted ? p.sent : 0, p.text.length)); // the stop of all ends it from outside
      this.failures++;
      log.warn(`[speech] warm summarizer died mid-request: ${why}`);
      p.resolve({ error: 'process-died', detail: why });
    }
  }

  _touchIdle() {
    clearTimeout(this.idleTimer);
    this.idleTimer = setTimeout(() => this.stop('idle'), IDLE_SHUTDOWN_MS);
    // A pending shutdown must never be a reason to stay alive. Without unref a
    // ten-minute timer holds the event loop open, which hangs anything that
    // would otherwise exit.
    if (typeof this.idleTimer.unref === 'function') this.idleTimer.unref();
  }

  /** Newline-delimited JSON. Assistant text accumulates; `result` ends the turn. */
  _consume(chunk) {
    this.buf += chunk;
    let i;
    while ((i = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 1);
      if (!line.trim()) continue;
      let event;
      try { event = JSON.parse(line); } catch { continue; }
      const p = this.pending;
      if (!p) continue;
      this.spent.heard(event);

      if (event.type === 'assistant') {
        const blocks = (event.message && event.message.content) || [];
        for (const b of blocks) {
          if (b && b.type === 'text' && typeof b.text === 'string') p.text += b.text;
        }
      } else if (event.type === 'result') {
        // One message produces one result, which is what pairs request to reply.
        this.pending = null;
        clearTimeout(p.timer);
        used(this.spent.result(event));
        const summary = p.text.trim();
        // "Not logged in", "API Error: ...": the program's own words, not a summary.
        if (event.is_error) {
          this.failures++;
          log.warn(`[speech] no summary: ${summary.slice(0, 200)}`);
          p.resolve({ error: 'refused' });
        } else if (summary) { this.failures = 0; p.resolve({ summary }); }
        else { this.failures++; p.resolve({ error: 'no-output' }); }
      }
    }
  }

  async _turn(prompt) {
    // Recycle before the turn, so the restart cost lands on a request that was
    // going to pay startup anyway rather than delaying the following one.
    if (this.child && this.turns >= RECYCLE_AFTER) this.stop('recycle');

    if (!this.child) {
      const started = await this.start();
      if (!started.ok) {
        return started.error === 'halted'
          ? { error: 'halted', reason: started.reason }
          : { error: started.error, detail: started.detail };
      }
      // It has ended again, or was stopped, before this went on.
      if (!this.child) return { error: 'process-died', detail: 'ended at once' };
    }

    return new Promise((resolve) => {
      // A halt between spawn and request must still refuse.
      const gate = driverStore.isHalted();
      if (gate.halted) {
        this.stop('halted');
        driverStore.appendEvent('SPAWN_VETOED', { name: 'speech-summary', reason: gate.reason });
        return resolve({ error: 'halted', reason: gate.reason });
      }

      this.turns++;
      this._touchIdle();

      const timer = setTimeout(() => {
        used(this.spent.lost(this.pending.sent, this.pending.text.length));
        this.pending = null;
        this.failures++;
        log.warn(`[speech] warm turn timed out after ${SUMMARY_TIMEOUT_MS}ms; restarting`);
        this.stop('timeout');
        resolve({ error: 'timeout' });
      }, SUMMARY_TIMEOUT_MS);

      this.pending = { resolve, timer, text: '', sent: prompt.length };

      try {
        this.child.stdin.write(JSON.stringify({
          type: 'user',
          message: { role: 'user', content: prompt },
        }) + '\n');
      } catch (err) {
        this.pending = null;
        clearTimeout(timer);
        this.stop('write-failed');
        resolve({ error: 'stdin-failed', detail: String(err && err.message || err) });
      }
    });
  }

  /** Public entry. Serialized: one conversation cannot run two turns at once. */
  request(prompt) {
    const run = () => this._turn(prompt);
    const result = this.tail.then(run, run);
    this.tail = result.then(() => {}, () => {});   // keep the chain alive either way
    return result;
  }
}

const warm = new WarmSummarizer();
const givenUp = () => warm.failures >= MAX_CONSECUTIVE_FAILURES && Date.now() - warm.lastTryAt < RETRY_AFTER_MS;

/**
 * Condense a reply with Haiku, through the warm process so startup is paid once
 * rather than per summary.
 *
 * Every failure path returns an error rather than throwing; the renderer falls
 * back to its local extractive summary, so speech degrades instead of stopping.
 */
async function summarize(text, maxWords) {
  const clean = typeof text === 'string' ? text.trim() : '';
  const words = Number(maxWords);
  if (!clean) return { error: 'empty' };
  if (!Number.isFinite(words) || words <= 0) return { error: 'bad-budget' };

  if (givenUp()) {
    return { error: 'giving-up', detail: `${warm.failures} consecutive failures` };
  }

  const startedAtMs = warm.lastTryAt = Date.now();
  const res = await warm.request(buildPrompt(clean, Math.round(words)));
  if (res.summary) res.ms = Date.now() - startedAtMs;
  return res;
}

function init(ctx) {
  log = ctx.log;
  cleanEnv = ctx.cleanEnv;
  PROJECTS_DIR = ctx.PROJECTS_DIR;
  getCachedFolder = ctx.getCachedFolder;
  driverStore = ctx.driverStore;
  custody = ctx.custody;
  planClaude = ctx.planClaude || null; // only on Windows
  used = ctx.used || used; // what each summary cost (own-use.js)

  ipcMain.handle('speech-new-text', (_event, sessionId, sinceBytes) =>
    newTextSince(sessionId, sinceBytes));

  ipcMain.handle('speech-summarize', (_event, text, maxWords) =>
    summarize(text, maxWords));

  // Called when the focused session starts working, so the process is ready by
  // the time its reply lands.
  ipcMain.handle('speech-warmup', () => {
    if (warm.isRunning()) return { ok: true, already: true };
    if (givenUp()) return { ok: false, error: 'giving-up' };
    return warm.start();
  });

  // Called on HALT. A process you deliberately stopped should not still be
  // running, so this kills it rather than merely refusing future work.
  ipcMain.handle('speech-shutdown', () => {
    warm.stop('requested');
    return { ok: true };
  });
}

module.exports = {
  init, newTextSince, summarize, buildPrompt, resolveClaudeBin,
  warm,
  MAX_TURN_BYTES, RECYCLE_AFTER, MAX_CONSECUTIVE_FAILURES, RETRY_AFTER_MS,
};
