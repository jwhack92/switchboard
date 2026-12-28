'use strict';
// folder-texts.js: "Where it stands" on the page of a folder (public/folder-page.js): what was done last, what is open
// and what comes next, written by the small model that writes the cards. It goes the way of the cards (askOther of
// card-texts.js): the same switch, model and pause, and it counts among the same texts of an hour and the same cost.
//
// Nothing is written unless a page asks, and only when something was said in the folder since the last text.
// The overview of all projects (public/projects-overview.js) asks for many at once, and that only reads what is kept.
//
//   folder-text-words.js      what is sent, and what is read out of the answer
//   session-standing-read.js  what was said last in a session, read by the thread of session-files.js

const crypto = require('crypto');
const fsp = require('fs/promises');
const path = require('path');
const { samePathKey } = require('./public/worktree-groups');
const { ageText } = require('./public/sidebar-model');
const { RULES, PARTS, MOST_LINES, messageFor, readText, tellingParts } = require('./folder-text-words');
const { cleaned } = require('./card-text-words');

const MOST_KEPT = 60;                  // folders
const APART_MS = 5 * 60_000;           // between two texts of one folder
const MOST_READ = 5;                   // sessions whose last words go in
const MOST_ASKED = 200;                // sessions of a page whose own text is asked for
const MOST_FOLDERS = 300;              // of one overview
const FEW_MOST = 5;                    // new texts in FEW_MS for the overviews of all windows together: at most $0.02 an hour with Haiku
const FEW_MS = 10 * 60_000;
const WAIT_MS = 60_000;                // for the overviews, while one of theirs is written, and after one that could not be sent
const MOST_WORDS = 3;                  // sessions whose last words stand there without a text
const WORDS_CHARS = 220;
const HANDOFF_BYTES = 256 * 1024;
const HANDOFF_OLD_MS = 14 * 24 * 60 * 60_000; // before the last session: it says nothing of now

const isText = (value) => typeof value === 'string';
const isLines = (value) => Array.isArray(value) && value.length <= MOST_LINES && value.every(isText);

/** What was kept, as far as it can be read: [[key, { done, open, next, atMs, wordsMs }]], the oldest first. */
function keptTexts(stored) {
  return (Array.isArray(stored) ? stored : [])
    .filter((one) => one && isText(one.folder) && PARTS.every((part) => isLines(one[part])) && Number.isFinite(one.atMs))
    .map(({ folder, done, open, next, atMs, wordsMs }) => [folder, { done, open, next, atMs, wordsMs: Number(wordsMs) || 0 }]).slice(-MOST_KEPT);
}

/**
 * The newest handoff that a session in this folder wrote, or null: { writtenMs, text }. dir: ~/.claude/handoffs.
 * slug: what Claude Code calls the folder. The file has to lie in dir: its path comes out of another file.
 */
async function newestHandoff(dir, slug) {
  if (!slug || !/^[\w.-]+$/.test(slug)) return null;
  const index = await fsp.readFile(path.join(dir, 'latest', `${slug}.json`), 'utf8').then(JSON.parse).catch(() => null);
  const newest = (Array.isArray(index?.entries) ? index.entries : [])
    .filter((one) => isText(one?.path) && Number.isFinite(one.written_at)).sort((a, b) => b.written_at - a.written_at)[0];
  if (!newest) return null;
  const root = await fsp.realpath(dir).catch(() => null);
  const file = await fsp.realpath(newest.path).catch(() => null);
  if (!root || !file || !file.endsWith('.md') || !file.startsWith(root + path.sep)) return null;
  const stat = await fsp.stat(file).catch(() => null);
  if (!stat?.isFile() || stat.size > HANDOFF_BYTES) return null;
  const text = tellingParts(await fsp.readFile(file, 'utf8').catch(() => ''));
  return text ? { writtenMs: newest.written_at * 1000, text } : null;
}

/**
 * askOther, isOn, kept(id)   card-texts.js
 * standing(id)               session-standing-read.js, or null
 * titleOf(id), slugOf(id)    of a session; slug: the name of the folder its transcript is in
 * isWorking(id)
 * handoff(slug)              newestHandoff of the folder of the handoffs
 * load(), save(list)         the texts
 */
function createFolderTexts({ registry, log, askOther, isOn, kept, standing, titleOf, slugOf, isWorking = () => false, handoff = async () => null, load, save, now = Date.now }) {
  let texts = new Map();
  try { texts = new Map(keptTexts(load())); } catch (err) { log.error('[folder-texts] not read:', err.message); }
  const looks = new Set();   // keys of folders whose text is being written
  let few = [];              // when a text of an overview went to Claude
  let isFewWritten = false;  // one is being written for an overview, or waits for its turn: no other one is begun
  let heldTillMs = 0;        // none could be sent for an overview: not before this
  const failed = new Map();  // key → the words a text could not be made of: only newer ones are tried

  const shown = (key) => {
    const text = texts.get(key);
    return text ? { done: text.done, open: text.open, next: text.next, atMs: text.atMs } : null;
  };

  function keep(key, text) {
    texts.delete(key); // to the end: the newest stay
    texts.set(key, text);
    for (const old of [...texts.keys()].slice(0, -MOST_KEPT)) texts.delete(old);
    try { save([...texts].map(([folder, value]) => ({ folder, ...value }))); } catch (err) { log.error('[folder-texts] not saved:', err.message); }
  }

  const asked = (data) => {
    const folder = isText(data?.folder) && data.folder ? data.folder : null;
    const ids = (Array.isArray(data?.ids) ? data.ids : []).filter((id) => isText(id) && id).slice(0, MOST_ASKED);
    return folder && { folder, key: samePathKey(folder), ids, name: isText(data.name) ? data.name : path.basename(folder) };
  };

  /** What is there already. ids: the sessions the page shows, for what is kept of each. */
  function state(data) {
    const one = asked(data);
    if (!one) return { ok: false, error: 'No folder' };
    const cards = Object.fromEntries(one.ids.map((id) => [id, kept(id)]).filter(([, text]) => text));
    return { ok: true, isOn: isOn(), text: isOn() ? shown(one.key) : null, cards, isWriting: looks.has(one.key) };
  }

  /** What is there already of many folders, in their order. Nothing is read or written for it. */
  function states(data) {
    const folders = (Array.isArray(data?.folders) ? data.folders : []).slice(0, MOST_FOLDERS);
    return { ok: true, isOn: isOn(), folders: folders.map((of) => { const { text = null, cards = {}, isWriting = false } = state(of); return { text, cards, isWriting }; }) };
  }

  /**
   * Reads the last words of the folder, and has a text written when they are newer than the last one. ids: its
   * sessions, the one used last first. mayWrite false: it only reads; 'few': it asks for many folders, see FEW_MOST.
   * → { ok, words: [{ id, said }], isWriting }, for 'few' with fullTillMs: until then no more are begun, or 0.
   * The text comes as 'folder-text' { folder, how, text, fullTillMs }, how as of write().
   */
  async function look(data) {
    const one = asked(data);
    if (!one) return { ok: false, error: 'No folder' };
    const read = await Promise.all(one.ids.slice(0, MOST_READ).map(async (id) => {
      try { return { id, ...await standing(id) }; } catch (err) { log.warn(`[folder-texts] not read: ${err.message}`); return { id }; }
    }));
    const sessions = read.filter((session) => session.pieces?.length);
    const words = sessions.map(({ id, pieces }) => ({ id, said: cleaned(pieces.findLast(({ who }) => who !== 'user')?.text || '', WORDS_CHARS) }))
      .filter(({ said }) => said).slice(0, MOST_WORDS);
    const isFew = data.mayWrite === 'few';
    if (data.mayWrite !== false && !(isFew && fullTill()) && sessions.length && isOn() && !looks.has(one.key) && isDue(one.key, sessions)) {
      looks.add(one.key);
      if (isFew) isFewWritten = true;
      const onStart = () => { if (isFew) few.push(now()); };
      write(one, sessions, onStart).catch((err) => { log.warn(`[folder-texts] ${err.message}`); return 'failed'; }).then((how) => {
        looks.delete(one.key);
        if (isFew) isFewWritten = false;
        if (isFew && how === 'held') heldTillMs = now() + WAIT_MS;
        registry.broadcast('folder-text', { folder: one.folder, how, text: isOn() ? shown(one.key) : null, fullTillMs: fullTill() });
      });
    }
    return { ok: true, words, isWriting: looks.has(one.key), ...(isFew && { fullTillMs: fullTill() }) };
  }

  /**
   * Until when no text is begun for an overview, or 0. One at a time: card-texts.js lets only one wait, and with
   * more than one on the way nobody knew how many of them count. Set back, the clock makes no room and holds nothing up.
   */
  function fullTill() {
    const nowMs = now();
    few = few.map((ms) => Math.min(ms, nowMs)).filter((ms) => nowMs - ms < FEW_MS);
    if (few.length >= FEW_MOST) return few[0] + FEW_MS;
    if (isFewWritten) return nowMs + WAIT_MS;
    return heldTillMs > nowMs && heldTillMs <= nowMs + WAIT_MS ? heldTillMs : 0;
  }

  const newestOf = (sessions) => Math.max(...sessions.map(({ wordsMs }) => Number(wordsMs) || 0));
  function isDue(key, sessions) {
    const before = texts.get(key);
    const newest = newestOf(sessions);
    if (newest <= Math.max(before?.wordsMs || 0, failed.get(key) || 0)) return false;
    return !before || now() - before.atMs >= APART_MS || now() < before.atMs;
  }

  /** → 'written', 'held' (no text may be written now) or 'failed'. onStart(): it goes to Claude. */
  async function write({ key, name }, sessions, onStart) {
    const newest = newestOf(sessions);
    const ago = (ms) => ageText(ms, now()) || 'some time';
    const left = await handoff(slugOf(sessions[0].id)).catch(() => null);
    const isTelling = left && left.writtenMs > newest - HANDOFF_OLD_MS;
    const message = messageFor({
      name, before: texts.get(key) || null, mark: crypto.randomBytes(6).toString('hex'),
      sessions: sessions.map(({ id, pieces, wordsMs }) => ({ title: titleOf(id), ago: ago(wordsMs), isWorking: isWorking(id), where: kept(id)?.where || '', pieces })),
      handoff: isTelling ? { ago: ago(left.writtenMs), text: left.text } : null,
    });
    const answer = await askOther({ rules: RULES, message, onStart });
    if (answer.error) return ['held', 'stopped'].includes(answer.error) ? 'held' : 'failed';
    const text = readText(answer.text);
    if (!text) {
      failed.set(key, newest);
      log.warn('[folder-texts] no text (not as asked)');
      return 'failed';
    }
    keep(key, { ...text, atMs: now(), wordsMs: newest });
    return 'written';
  }

  return {
    state, states, look,
    registerIpc(ipcMain) {
      ipcMain.handle('folder-text', (_event, data) => state(data));
      ipcMain.handle('folder-texts', (_event, data) => states(data));
      ipcMain.handle('folder-text-look', (_event, data) => look(data));
    },
  };
}

module.exports = { createFolderTexts, newestHandoff, keptTexts, MOST_KEPT, APART_MS };
