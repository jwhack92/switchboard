'use strict';
// ask-notes-answer.js: the Claude process that answers questions to the notes, one for each window.
//
// Like the helper of the spoken summaries (speech-ipc.js) it is one process that stays for the next
// question: to start one takes seconds. It may only read, and only in the folder that is asked. Nothing
// is started before a question was sent, and nothing of a question or an answer goes into the log.
//
// What was asked before is kept here, in memory, until the page says that a new question begins: a
// follow-up can come after the process has ended (idle, stopped, recycled), and the next one is told. So are
// the notes that were given: a new process knows none of them.

const { StringDecoder } = require('string_decoder');
const { messageWords } = require('./values');
const { RULES, readAnswer } = require('./ask-notes-text');
const { flagsFor, WITHOUT_NOTES, asInput, troubleOf, createSpent } = require('./own-claude');

const HELPER = 'ask-notes-warm'; // the name of the process in the registry (driver-custody.js)
const IDLE_MS = 10 * 60_000;
const SILENT_MS = 60_000;
const LONGEST_MS = 5 * 60_000;
const SAY_MS = 60;               // the pieces of an answer come faster than a page has to draw them
const RECYCLE_AFTER = 20;        // questions; what a process has read stays in its conversation
const MOST_BEFORE = 6;
const MOST_LINE = 8 * 1024 * 1024;

const argsFor = (model) => [
  ...flagsFor({ model, effort: 'medium', rules: RULES }), '--include-partial-messages',
  // Both take any number of names, so a flag ends the first, and the second is the last of all.
  '--tools', 'Read',
  '--allowedTools', 'Read(./**)',
];

const SAID = {
  halted: 'All starts are stopped, so Claude is not asked.',
  start: 'Claude Code could not be started.',
  folder: 'This folder does not answer now.',
  record: 'Claude Code was not started: the list of running programs could not be written, and a stop would not find it.',
  silent: 'Claude has said nothing for a minute.',
  long: 'The answer took more than 5 minutes.',
  died: 'Claude Code ended before the answer was there.',
  empty: 'Claude gave no answer.',
  error: 'Claude Code ended the answer with an error and did not say which.',
};

/**
 * launch(model)      { file, args, verbatim } of the program with argsFor(model), or { error }
 * spawn              as in spawn-off-main.js; record: what it writes into the registry of running programs
 * end(child)         ends it with all it has started; forget(pid): it has ended by itself
 * haltedNow()        whether all starts are stopped; vetoed(): Claude was not asked for that reason
 * tell(event)        to the window: { askId, kind, ... }
 * used(spent)        once for every question that was sent, for own-use.js
 */
function createAnswerer({ launch, spawn, env, record, end, forget, haltedNow, vetoed = () => {}, tell, log, used = () => {}, later = setTimeout, silentMs = SILENT_MS, idleMs = IDLE_MS, longestMs = LONGEST_MS, sayMs = SAY_MS }) {
  let run = null;    // the process: { child, folder, model, isUp, turns, given, buffer }, given: path → { version, lines }
  let turn = null;   // the question that is being answered
  let before = [];   // [{ question, answer }], all of one folder
  let noted = new Map(); // and its notes: path → the numbers of the lines that matched; those of the last question at the end
  let lastFolder = null;
  let idle = null;
  let isClosed = false;

  const timer = (fn, ms) => { const one = later(fn, ms); one.unref?.(); return one; };

  function endChild(child) {
    try { end(child); } catch (err) { log.warn(`[ask-notes] pid ${child.pid} could not be ended: ${err.code || err.name}`); }
  }

  /** The process goes. What it still says is not heard any more. */
  function drop(why) {
    clearTimeout(idle);
    const gone = run;
    run = null;
    if (!gone) return;
    log.info(`[ask-notes] the process ends (${why})${gone.isUp ? `, pid ${gone.child.pid}` : ''}`);
    if (gone.isUp && turn) turn.wasEnded = true; // it had begun with what was sent
    if (gone.isUp) endChild(gone.child); // else as soon as it is there: started()
  }

  /** This question is over. */
  function over(event) {
    const { askId, timers } = turn;
    for (const one of Object.values(timers)) clearTimeout(one);
    if (turn.isSent && !turn.isCounted) used(turn.spent.lost(turn.wasEnded ? RULES.length + turn.message.length : 0, (turn.whole + turn.piece).length));
    turn = null;
    clearTimeout(idle);
    if (run) idle = timer(() => drop('idle'), idleMs);
    tell({ askId, ...event });
  }

  function failed(error, more = {}) {
    drop('failed');
    over({ kind: 'failed', error, isLimit: false, isLogin: false, ...more });
  }

  /** All starts are stopped, so this question is not asked. */
  function veto() {
    vetoed();
    failed(SAID.halted);
  }

  function remember(question, answer) {
    before = [...before, { question, answer }].slice(-MOST_BEFORE);
  }

  function heard() {
    if (!turn?.isSent || turn.isDone) return;
    clearTimeout(turn.timers.silent);
    turn.timers.silent = timer(() => failed(SAID.silent), silentMs);
  }

  function begin({ folder, model, isThere }) {
    const plan = launch(argsFor(model));
    if (plan.error) return { error: plan.error };
    const child = spawn(plan.file, plan.args, {
      cwd: folder, env: { ...env, ...WITHOUT_NOTES, FORCE_COLOR: '0' }, stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true, windowsVerbatimArguments: !!plan.verbatim,
      record: { ...record, cwd: folder, tag: HELPER, cmdlineNeedle: 'claude' },
    });
    const mine = { child, folder, model, isUp: false, turns: 0, given: new Map(), buffer: '', spent: createSpent(model) };
    const isMine = () => run === mine;
    child.on('spawn', () => {
      mine.isUp = true;
      // Not wanted any more, or a stop came while it was being started, which did not find it.
      if (!isMine() || haltedNow()) {
        endChild(child);
        if (!isMine()) return;
        run = null;
        if (turn) veto();
        return;
      }
      log.info(`[ask-notes] the process runs, pid ${child.pid}`);
      if (turn?.message) send();
    });
    child.on('error', (err) => {
      if (!isMine()) return;
      log.warn(`[ask-notes] the process: ${err.code || err.name}`);
      if (mine.isUp) return; // about something else: its end is told by 'exit'
      run = null;
      const asked = turn;
      if (!asked) return;
      if (err.code !== 'ENOENT') { failed(err.code === 'NOT_RECORDED' ? SAID.record : SAID.start); return; }
      // The program or the folder it was to begin in is not there: the error is the same.
      isThere().then((is) => { if (turn === asked && !run) failed(is ? SAID.start : SAID.folder); }, () => { if (turn === asked && !run) failed(SAID.start); });
    });
    child.on('exit', (code) => {
      if (!isMine()) return;
      run = null;
      clearTimeout(idle);
      forget(child.pid);
      log.info(`[ask-notes] the process has ended, code ${code}`);
      if (turn && haltedNow()) turn.wasEnded = true; // by the stop, which found it in the list of running programs
      if (turn && !turn.isDone) failed(haltedNow() ? SAID.halted : `${SAID.died}${mine.lastWords ? ` It said: ${mine.lastWords}` : ''}`, troubleOf(mine.lastWords || ''));
    });
    child.stdin.on('error', () => {}); // it has ended, which 'exit' tells
    const utf8 = new StringDecoder('utf8'); // a letter can be cut in two by the pipe
    child.stdout.on('data', (piece) => { if (isMine()) read(utf8.write(piece)); });
    child.stderr.on('data', (piece) => { mine.lastWords = `${mine.lastWords || ''}${piece}`.slice(-400).trim(); });
    return { run: mine };
  }

  function send() {
    if (haltedNow()) { veto(); return; }
    turn.isSent = true;
    turn.spent = run.spent;
    turn.timers.longest = timer(() => failed(SAID.long), longestMs);
    heard();
    run.turns += 1;
    run.child.stdin.write(asInput(turn.message));
  }

  // --- What it says ---

  function read(piece) {
    heard();
    run.buffer += piece;
    for (let at; run && (at = run.buffer.indexOf('\n')) >= 0;) {
      const line = run.buffer.slice(0, at);
      run.buffer = run.buffer.slice(at + 1);
      let event = null;
      try { event = JSON.parse(line); } catch { continue; }
      if (event && typeof event === 'object' && turn?.isSent && !turn.isDone && !event.parent_tool_use_id) hear(event);
    }
    if (run && run.buffer.length > MOST_LINE) { if (turn) failed(SAID.empty); else drop('too much output'); }
  }

  const soFar = () => turn.whole + turn.piece;

  function say() {
    turn.timers.say = null;
    const { text } = readAnswer(soFar(), { isOpen: true });
    if (!text || text === turn.said) return;
    turn.said = text;
    tell({ askId: turn.askId, kind: 'text', text });
  }

  function hear(event) {
    turn.spent.heard(event);
    if (event.type === 'stream_event') {
      const { type, delta } = event.event || {};
      if (type !== 'content_block_delta' || delta?.type !== 'text_delta' || typeof delta.text !== 'string') return;
      turn.piece += delta.text;
      turn.isStreamed = true;
      turn.timers.say ??= timer(say, sayMs);
    } else if (event.type === 'assistant') {
      turn.error = event.error || turn.error;
      if (event.error) turn.trouble = messageWords(event.message?.content) || turn.trouble;
      for (const block of Array.isArray(event.message?.content) ? event.message.content : []) {
        if (block?.type === 'text' && typeof block.text === 'string') {
          turn.whole += block.text; // what came in pieces, once more
          turn.piece = '';
          turn.timers.say ??= timer(say, sayMs);
        } else if (block?.type === 'tool_use') {
          // What it said until now was about its search, and is not the answer.
          Object.assign(turn, { whole: '', piece: '' });
          const file = block.input?.file_path;
          if (typeof file === 'string') turn.opened.add(turn.nameOf(file));
          tell({ askId: turn.askId, kind: 'reading', count: turn.opened.size });
        }
      }
    } else if (event.type === 'user') {
      const blocks = Array.isArray(event.message?.content) ? event.message.content : [];
      const refused = blocks.find((block) => block?.type === 'tool_result' && block.is_error);
      if (refused) turn.refused = messageWords(typeof refused.content === 'string' ? refused.content : refused.content || '').replace(/<[^>]{0,40}>/g, '').trim().slice(0, 300);
    } else if (event.type === 'result') {
      turn.isCounted = true;
      used(turn.spent.result(event));
      finish(event);
    }
  }

  async function finish(event) {
    const mine = turn;
    const result = typeof event.result === 'string' ? event.result : '';
    if (event.is_error) {
      // Not what was written of the answer: it can speak of limits and logins too. Words that did not come in
      // pieces are not the model's but those of the program.
      const said = soFar();
      const words = [Array.isArray(event.errors) ? event.errors.join(' ') : '', mine.trouble, result.trim() === said.trim() ? '' : result, mine.isStreamed ? '' : said]
        .map((one) => one.trim()).find(Boolean)?.slice(0, 300) || '';
      const about = troubleOf(words, mine.error);
      failed(about.isLogin ? 'Claude Code is not signed in. Type /login in a session, then try again.' : words ? `Claude Code said: ${words}` : SAID.error, about);
      return;
    }
    const raw = soFar() || result;
    const { text, found, sources } = readAnswer(raw);
    if (!text && found) {
      failed(mine.refused ? `${SAID.empty} Something it wanted to read was refused: ${mine.refused}` : SAID.empty);
      return;
    }
    mine.isDone = true; // whatever becomes of the process now, the answer is there
    for (const one of Object.values(mine.timers)) clearTimeout(one);
    let places = [];
    try { places = await mine.sourcesOf(sources, text); } catch (err) { log.warn(`[ask-notes] the sources could not be looked up: ${err.code || err.name}`); }
    if (turn !== mine) return; // stopped meanwhile
    remember(mine.question, text || 'The notes do not answer this.');
    over({ kind: 'done', text, sources: places, found });
  }

  // --- What is asked of it ---

  /** Ends the answer that is being written. The process goes too: it would write on. */
  function stop() {
    if (!turn) return;
    const { question } = turn;
    const said = turn.isSent ? readAnswer(soFar(), { isOpen: true }).text : '';
    drop('stopped');
    if (said) remember(question, `${said}\n(stopped here)`);
    over({ kind: 'stopped' });
  }

  /**
   * job: { askId, question, folder, model, isFollowUp, sourcesOf(block, text), nameOf(file),
   *        prepare({ given, before, earlier }) }, prepare reading the notes, which takes a moment. earlier: what was
   * noted, for a process that does not know it. Answers { message, gave: [{ path, version, lines }], notes: [{ path, matches }] },
   * gave being what is in the message, and notes all that this answer is from, also those that were given before
   */
  async function ask(job) {
    stop();
    if (isClosed) return;
    clearTimeout(idle);
    if (!job.isFollowUp || lastFolder !== job.folder) { before = []; noted = new Map(); }
    lastFolder = job.folder;
    if (run && ((!job.isFollowUp && run.turns) || run.folder !== job.folder || run.model !== job.model || run.turns >= RECYCLE_AFTER)) drop('another question');
    const mine = turn = { ...job, timers: {}, opened: new Set(), whole: '', piece: '', said: '', isSent: false, isDone: false, isStreamed: false, trouble: '', refused: '', error: null };
    if (haltedNow()) { veto(); return; }
    if (!run) {
      const begun = begin(job);
      if (begun.error) { failed(begun.error); return; }
      run = begun.run;
    }
    try {
      const known = run.turns ? { before: [], earlier: new Map() } : { before, earlier: noted };
      const { message, gave, notes } = await job.prepare({ given: run.given, ...known });
      if (turn !== mine || !run) return;
      for (const { path, version, lines } of gave) {
        const had = run.given.get(path);
        run.given.set(path, { version, lines: new Set([...(had?.version === version ? had.lines : []), ...lines]) });
      }
      for (const { path, matches } of notes) {
        const all = new Set([...(noted.get(path) || []), ...matches]);
        noted.delete(path);
        noted.set(path, all);
      }
      for (const path of notes.length ? notes.map((one) => one.path) : run.given.keys()) mine.opened.add(mine.nameOf(path));
      tell({ askId: mine.askId, kind: 'reading', count: mine.opened.size });
      mine.message = message;
    } catch (err) {
      log.warn(`[ask-notes] the notes could not be read: ${err.code || err.name}`);
      if (turn === mine) failed('The notes could not be read.');
      return;
    }
    if (run.isUp) send();
  }

  return {
    ask,
    stop: (askId) => { if (turn?.askId === askId) stop(); },
    /** A new question, or the page has gone: nothing of the old one stays. */
    end(why = 'new question') { stop(); drop(why); before = []; noted = new Map(); },
    close() { isClosed = true; stop(); drop('the window closes'); before = []; noted = new Map(); },
    isRunning: () => !!run,
  };
}

module.exports = { createAnswerer, argsFor, HELPER, SILENT_MS, IDLE_MS, RECYCLE_AFTER };
