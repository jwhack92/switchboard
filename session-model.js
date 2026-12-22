'use strict';
// session-model.js: which model and effort a running session uses now, for the button in
// its header and its menu (public/model-choice.js), and what Claude Code answered to a
// change of them, when the screen did not show it (message-all.js).
//
// From the end of its transcript: the model of the last answer, and the answers to
// /model and /effort. An effort counts only when it was set after this program was
// started, for the next start may not have it any more; before that it is the one of
// the start options. When neither says it, nobody does, and it is left out.
//
// Read when a window asks, never by a clock.

const path = require('path');
const { linesFromEnd } = require('./transcript-tail');
const { isModelName, lineOf, readAnswer, plain } = require('./public/model-words');

/** What is read at most, of the lines that are new since the last time. */
const MAX_BYTES = 4 * 1024 * 1024;
/** When the transcript is looked at for an answer the screen did not show. */
const ANSWER_LOOK_MS = [0, 700, 2000];
/** Clocks of one computer; the line is written after the Enter. */
const CLOCK_SLACK_MS = 1000;
const NAMES_KEPT_MS = 10 * 60 * 1000;
const NAMES_MAX = 8;

const STDOUT = /<local-command-stdout>([^]*?)<\/local-command-stdout>/;
const atMsOf = (entry) => Date.parse(entry.timestamp) || 0;

/** The words of a command of Claude Code itself in this entry, or null. A user can write the same marks, but not as the whole message. */
function commandAnswer(entry) {
  const { content } = entry.message || entry;
  const text = typeof content === 'string' ? content : Array.isArray(content) && content.length === 1 ? content[0]?.text : null;
  return typeof text === 'string' && text.startsWith('<local-command-stdout>') ? plain(STDOUT.exec(text)?.[1]) : null;
}

/**
 * { model, set, effort, upTo } from the end of a transcript.
 *   model   the one of the last answer, or null
 *   set     the name /model said after that answer, or ''
 *   effort  what /effort said last after sinceMs; '' when it was not used; null when that is not known
 * known: what this gave the last time; only what came after it is read.
 */
async function readUse(file, sinceMs, known = null) {
  let model = null, set = '', effort = null, upTo = null, bytes = 0;
  const done = () => ({ model, set, effort, upTo: upTo ?? 0 });
  for await (const { line, start } of linesFromEnd(file)) {
    upTo ??= start + Buffer.byteLength(line);
    if (known && upTo < known.upTo) known = null; // written anew
    if (known && start < known.upTo) {
      if (!model) { model = known.model; set ||= known.set; }
      effort ??= known.effort;
      return done();
    }
    bytes += line.length;
    const answered = !model && line.includes('"type":"assistant"');
    if (answered || line.includes('<local-command-stdout>')) {
      let entry = null;
      try { entry = JSON.parse(line); } catch { /* being written */ }
      if (entry && entry.isSidechain !== true) {
        const used = answered && entry.type === 'assistant' ? entry.message?.model : null;
        if (isModelName(used)) model = used;
        const said = commandAnswer(entry);
        if (said && !model && !set) set = readAnswer('model', said).now;
        if (said && effort === null && atMsOf(entry) >= sinceMs) effort = readAnswer('effort', said).now || null;
      }
    }
    if (model && effort) return done();
    if (bytes > MAX_BYTES) return done();
  }
  effort ??= '';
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
 * idOf(session): the id it has now. usedModels(): the names in the token store, the most used first.
 * choose(choice, ids): message-all.js.
 */
function createSessionModel({ ipcMain, projectsDir, findSession, idOf, usedModels, choose, log, now = Date.now, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) }) {
  const kept = new WeakMap(); // session record → { file, use, was }. was: what its program used before a /clear gave it a new file
  let names = { list: [], atMs: -Infinity };

  const fileOf = (session) => path.join(projectsDir, session.projectFolder, `${idOf(session)}.jsonl`);

  async function use(id) {
    const { session } = findSession(id);
    if (!session || session.exited || session.isPlainTerminal) return null;
    const started = (!session.attachedTo && session.startedWith) || {}; // one in the background was started elsewhere
    const startedWith = { model: isModelName(started.model) ? started.model : '', effort: lineOf({ what: 'effort', value: started.effort }) ? started.effort : '' };
    const file = fileOf(session);
    const before = kept.get(session);
    const isSame = before?.file === file;
    const was = isSame ? before.was : before && { model: before.use.model || before.was?.model, set: before.use.set || before.was?.set, effort: before.use.effort || before.was?.effort };
    let found = null;
    try {
      found = await readUse(file, session._openedAt || 0, isSame ? before.use : null);
      kept.set(session, { file, use: found, was });
    } catch (err) {
      if (err.code !== 'ENOENT') log.warn('[session-model] transcript not read:', err.code || err.message);
    }
    // Without a transcript nothing has been said yet, and it is as it was started.
    const effort = !found || found.effort === '' ? was?.effort || startedWith.effort : found.effort || '';
    return { model: found?.model || was?.model || '', set: found?.set || (!found?.model && was?.set) || '', effort, startedWith };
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

  async function modelNames() {
    if (now() - names.atMs > NAMES_KEPT_MS) {
      try { names = { list: (await usedModels()).filter(isModelName).slice(0, NAMES_MAX), atMs: now() }; } catch (err) { log.warn('[session-model] no names:', err.message); }
    }
    return names.list;
  }

  ipcMain.handle('session-model-use', (_event, id) => use(id));
  ipcMain.handle('session-model-names', modelNames);
  ipcMain.handle('session-model-choose', (_event, choice, ids) => choose(choice, ids));

  return { use, answerTo, modelNames };
}

module.exports = { createSessionModel, readUse, readAnswerSince, MAX_BYTES };
