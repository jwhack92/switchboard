'use strict';
// session-model.js: which model and effort a running session uses now, for the button in
// its header and its menu (public/model-choice.js), and what Claude Code answered to a
// change of them, when the screen did not show it (message-all.js).
//
// From the end of its transcript: the model of the last answer, and the answers to
// /model and /effort. An effort counts only when it was set after this program was
// started, for the next start may not have it any more; before that it is the one of
// the start options. So is the model: a session resumed with --model runs on that one,
// and without it on the one it was left with. When nothing says it, it is left out.
//
// Read when a window asks, never by a clock.

const fs = require('fs');
const path = require('path');
const { linesFromEnd } = require('./transcript-tail');
const { MODELS, isModelName, lineOf, readAnswer, effortWith, plain } = require('./public/model-words');

/** What is read at most, of the lines that are new since the last time. */
const MAX_BYTES = 4 * 1024 * 1024;
/** When the transcript is looked at for an answer the screen did not show. */
const ANSWER_LOOK_MS = [0, 700, 2000];
/** Clocks of one computer; the line is written after the Enter. */
const CLOCK_SLACK_MS = 1000;
/** One write comes as several events. */
const QUIET_MS = 300;
const KNOWN_MAX = 60;
const NAMES_KEPT_MS = 10 * 60 * 1000;
const NAMES_MAX = 8;

/**
 * The exact names Claude Code itself knows: the list of prices it keeps in its settings file.
 * It is no promise that the account may use them; Claude Code says so when one is chosen. [] when there is none.
 */
async function knownNames(file) {
  try {
    const prices = JSON.parse(await fs.promises.readFile(file, 'utf8')).additionalModelCostsCache;
    return Object.keys(prices || {}).filter((name) => MODELS.some(([value]) => name.startsWith(`claude-${value}-`))).filter(isModelName).slice(0, KNOWN_MAX);
  } catch { return []; }
}

const STDOUT = /<local-command-stdout>([^]*?)<\/local-command-stdout>/;
const atMsOf = (entry) => Date.parse(entry.timestamp) || 0;

/** The words of a command of Claude Code itself in this entry, or null. A user can write the same marks, but not as the whole message. */
function commandAnswer(entry) {
  const { content } = entry.message || entry;
  const text = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 ? content[0]?.text : null;
  return typeof text === 'string' && text.startsWith('<local-command-stdout>') ? plain(STDOUT.exec(text)?.[1]) : null;
}

/**
 * { model, set, modelAt, effort, effortAt, upTo } from the end of a transcript.
 *   model   the one of the last answer, or null. It can be a name that cannot be typed.
 *   set     the name /model said after that answer, or ''
 *   effort  what /effort or /model said last after sinceMs; '' when neither was used; null when that is not known
 *   modelAt, effortAt   when that was written, 0 when it was not
 * known: what this gave the last time; only what came after it is read.
 */
async function readUse(file, sinceMs, known = null) {
  let model = null, set = '', effort, upTo = null, bytes = 0;
  let modelAt = 0, effortAt = 0;
  const done = () => ({ model, set, modelAt, effort, effortAt, upTo: upTo ?? 0 });
  for await (const { line, start } of linesFromEnd(file)) {
    upTo ??= start + Buffer.byteLength(line);
    if (known && upTo < known.upTo) known = null; // written anew
    if (known && start < known.upTo) {
      if (!model) { model = known.model; set ||= known.set; modelAt ||= known.modelAt; }
      if (effort === undefined) ({ effort, effortAt } = known);
      return done();
    }
    bytes += line.length;
    const answered = !model && line.includes('"type":"assistant"');
    if (answered || line.includes('<local-command-stdout>')) {
      let entry = null;
      try { entry = JSON.parse(line); } catch { /* being written */ }
      if (entry && entry.isSidechain !== true) {
        const used = answered && entry.type === 'assistant' ? entry.message?.model : null;
        // "<synthetic>" is no model. Any other name is the one in use, also when it could not be typed.
        if (typeof used === 'string' && used && !used.startsWith('<')) {
          model = plain(used).slice(0, 100);
          modelAt ||= atMsOf(entry);
        }
        const said = commandAnswer(entry);
        const change = said ? readAnswer('model', said) : null;
        if (change?.now && !model && !set) { set = change.now; modelAt = atMsOf(entry); }
        if (said && effort === undefined && atMsOf(entry) >= sinceMs) {
          // Each model has an effort of its own: after /model the one from before is not known to hold.
          const level = change?.now ? effortWith(said) || null : readAnswer('effort', said).now;
          if (level !== '') { effort = level; effortAt = atMsOf(entry); }
        }
      }
    }
    if (model && effort !== undefined) return done();
    if (bytes > MAX_BYTES) { effort ??= null; return done(); }
  }
  if (effort === undefined) effort = '';
  return done();
}

/** What Claude Code wrote about a /model or /effort line sent at sinceMs, or ''. */
async function readAnswerSince(file, what, sinceMs) {
  for await (const { line } of linesFromEnd(file)) {
    let entry = null;
    if (line.includes('"timestamp"')) try { entry = JSON.parse(line); } catch { /* being written */ }
    if (!entry) continue;
    if (atMsOf(entry) && atMsOf(entry) < sinceMs) return '';
    const said = commandAnswer(entry);
    if (said && readAnswer(what, said).took !== null) return said;
  }
  return '';
}

/**
 * findSession(id): { id, session } of a live one, by an earlier id too.
 * claudeFile: the settings file of Claude Code (.claude.json).
 * idOf(session): the id it has now. usedModels(): the names in the token store, the most used first.
 * inTurn(session): whether a turn of it runs, or may run. choose(choice, ids): message-all.js. tell(id): to the window that shows it, that its answer is another one now.
 */
function createSessionModel({ ipcMain, projectsDir, claudeFile = '', findSession, idOf, usedModels, choose, tell = () => {}, inTurn = (session) => !!session._cliBusy, log, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const kept = new WeakMap(); // session record → { file, use: what readUse gave of it, model, effort: the newest this program said, left: the model from before it }
  let names = { list: [], atMs: -Infinity };

  const fileOf = (session) => path.join(projectsDir, session.projectFolder, `${idOf(session)}.jsonl`);

  async function use(id) {
    const { session } = findSession(id);
    if (!session || session.exited || session.isPlainTerminal) return null;
    const started = (!session.attachedTo && session.startedWith) || {}; // one in the background was started elsewhere
    const startedWith = { model: isModelName(started.model) ? started.model : '', effort: lineOf({ what: 'effort', value: started.effort }) ? started.effort : '' };
    const mine = knownOf(session);
    const file = fileOf(session);
    if (mine.file !== file) {
      // After /clear the program goes on with what was set in the transcripts before.
      for (const id of session.priorIds || []) learn(mine, session, await readFrom(path.join(projectsDir, session.projectFolder, `${id}.jsonl`), session));
      Object.assign(mine, { file, use: null });
    }
    const found = await readFrom(file, session, mine.use);
    if (found && mine.file === file) mine.use = found;
    learn(mine, session, found);
    // Until this program has said something: as it was started, else as the transcript was left.
    const { model, set } = mine.model || (startedWith.model ? { model: startedWith.model, set: '' } : mine.left) || { model: '', set: '' };
    const effort = mine.effort ? mine.effort.value : found?.effort === null ? '' : startedWith.effort;
    return { model: model || '', set, effort, startedWith };
  }

  function knownOf(session) {
    if (!kept.has(session)) kept.set(session, { file: null, use: null, model: null, effort: null, left: null });
    return kept.get(session);
  }

  async function readFrom(file, session, known = null) {
    try { return await readUse(file, session._openedAt || 0, known); } catch (err) {
      if (err.code !== 'ENOENT') log.warn('[session-model] transcript not read:', err.code || err.message);
      return null;
    }
  }

  /** The newest word counts, be it from a transcript or from the screen (answered, below). */
  function learn(mine, session, found) {
    if (!found) return;
    const { model, set, modelAt, effort, effortAt } = found;
    if (model || set) {
      if (modelAt < (session._openedAt || 0)) mine.left = { model, set };
      else if (modelAt >= (mine.model?.atMs || 0)) mine.model = { model, set, atMs: modelAt };
    }
    if (effortAt && effortAt >= (mine.effort?.atMs || 0)) mine.effort = { value: effort || '', atMs: effortAt };
  }

  /** What Claude Code said to a line sent at atMs. The transcript has it later, and never before the first message. */
  function answered(session, what, said, atMs) {
    const { took, now: value } = readAnswer(what, said);
    if (!took || !value) return;
    const mine = knownOf(session);
    if (what === 'model') mine.model = { model: mine.model?.model || '', set: value, atMs };
    mine.effort = { value: what === 'model' ? effortWith(said) : value, atMs };
  }

  /** What the transcript says of a line that was sent, for a screen that did not show it. */
  async function answerTo(session, what, sentAtMs) {
    for (const ms of ANSWER_LOOK_MS) {
      if (ms) await wait(ms);
      try {
        const said = await readAnswerSince(fileOf(session), what, sentAtMs - CLOCK_SLACK_MS);
        if (said) return said;
      } catch { /* none yet */ }
    }
    return '';
  }

  const looking = new Set(); // sessions whose transcript is read in a moment

  /** A transcript was written, or main has read in it that a turn is over. Between two turns that can be a /model or /effort typed by hand. */
  async function noteTranscript(filename) {
    const id = path.basename(String(filename || ''), '.jsonl');
    const { session } = findSession(id);
    const mine = session && kept.get(session); // no window has asked for it: nobody shows it
    if (!mine || inTurn(session) || session.exited || looking.has(session) || mine.file !== fileOf(session)) return;
    looking.add(session);
    const words = ({ model, effort }) => JSON.stringify([model, effort]);
    const before = words(mine);
    await wait(QUIET_MS);
    looking.delete(session);
    if (session.exited || inTurn(session)) return; // the end of a turn is read anyway
    await use(id);
    if (words(mine) !== before) tell(idOf(session));
  }

  async function modelNames() {
    if (now() - names.atMs > NAMES_KEPT_MS) {
      try {
        const used = (await usedModels()).filter(isModelName).slice(0, NAMES_MAX);
        names = { list: [...new Set([...used, ...await knownNames(claudeFile)])], atMs: now() };
      } catch (err) { log.warn('[session-model] no names:', err.message); }
    }
    return names.list;
  }

  ipcMain.handle('session-model-use', (_event, id) => use(id));
  ipcMain.handle('session-model-names', modelNames);
  ipcMain.handle('session-model-choose', (_event, choice, ids) => choose(choice, ids));

  return { use, answerTo, answered, noteTranscript, modelNames };
}

module.exports = { createSessionModel, readUse, readAnswerSince, MAX_BYTES };
