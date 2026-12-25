'use strict';
// ask-notes-ipc.js: a question to a knowledge folder, asked from a page of its own.
//
// One channel, 'ask-notes', with a verb; what comes of an answer goes to the window that asked, by
// 'ask-notes-said'. The notes are found by ask-notes-find.js, the answer comes from ask-notes-answer.js,
// and every text is in ask-notes-text.js.
//
// The page never decides what is read or run. A folder it names must be one of the knowledge folders, which
// only main's folder picker makes; a note must be one that was found there; the search tool of a folder runs
// only where the user allowed it. main.js refuses the key of this setting in the channels that write settings.
// Questions and answers are kept in memory only, and never logged.

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { isInside } = require('./values');
const { findNotes, runTool, toolOf, aboutOf, matchingLines, searchWords, MOST_NOTES } = require('./ask-notes-find');
const { messageFor, placesIn, linesOf, fullSessionPrompt, MOST_SOURCES } = require('./ask-notes-text');
const { createAnswerer, HELPER } = require('./ask-notes-answer');
const { launcher } = require('./own-claude');

const ASK_NOTES = 'askNotes'; // the row in the settings: { folder, toolFolders, model, isAuto }
const MODELS = [
  { id: 'claude-haiku-5-5', name: 'Haiku 5.5' },
  { id: 'claude-sonnet-5-6', name: 'Sonnet 5.6' },
  { id: 'claude-opus-5-6', name: 'Opus 5.6' },
];
const SILENT = 'This folder does not answer now.';
const MOST_QUESTION = 4000;
const MOST_ANSWER = 20_000;

const MOST_FINDS = 4;     // whose lines are kept for the question they were for

/**
 * A folder leaves the knowledge folders (knowledge-ipc.js). Its search tool is off again: what stands at this path
 * when it is added once more can be something else.
 */
function forgetTool({ getSetting, setSetting }, dir) {
  const stored = getSetting(ASK_NOTES);
  if (Array.isArray(stored?.toolFolders) && stored.toolFolders.includes(dir)) setSetting(ASK_NOTES, { ...stored, toolFolders: stored.toolFolders.filter((one) => one !== dir) });
}

/** Something the page is told as it is. */
class Refused extends Error {}

/**
 * knowledge            the index of the notes (knowledge-ipc.js)
 * findRows(type, words)  the search index; answers(dir): whether the drive or share of a folder answers
 * projectFolders()     the folders of the projects that are known
 * used(spent)          what each question cost (own-use.js)
 * claudeProgram()      the full path of claude, or 'claude' when it was not found; planClaude(args): on Windows,
 *                      how one is started that is no program (launch-plan.js)
 */
function registerAskNotes({
  ipcMain, log, knowledge, getSetting, setSetting, driverStore, custody, findRows, answers = async () => true, projectFolders = () => [],
  env, claudeProgram, planClaude = null, used = () => {}, platform = process.platform, home = os.homedir(), programs, later,
  spawn = (...args) => require('./spawn-off-main').spawn(...args),
  execFile = (...args) => require('./spawn-off-main').execFile(...args),
}) {
  const windows = new Map(); // id of the page → { answerer, latest, folder, found }
  let lastId = 0;
  let isOver = false;

  const spelling = (file) => (platform === 'win32' ? path.resolve(file).toLowerCase() : path.resolve(file));
  const haltedNow = () => driverStore.isHalted().halted;
  function vetoed() {
    const { reason } = driverStore.isHalted();
    driverStore.appendEvent('SPAWN_VETOED', { name: HELPER, reason });
    log.warn(`[ask-notes] Claude is not asked: all starts are stopped (${reason})`);
  }

  // --- The setting ---

  function chosen() {
    const stored = getSetting(ASK_NOTES) || {};
    const { folders } = knowledge.list();
    const folder = folders.find((one) => one.path === stored.folder) || folders[0] || null;
    const allowed = Array.isArray(stored.toolFolders) ? stored.toolFolders : [];
    return {
      folders, folder,
      toolFolders: allowed.filter((dir) => folders.some((one) => one.path === dir)),
      usesTool: !!folder && allowed.includes(folder.path),
      model: MODELS.some((one) => one.id === stored.model) ? stored.model : MODELS[0].id,
      isAuto: stored.isAuto !== false,
    };
  }

  const isThere = async (dir) => await answers(dir) && !!(await fs.promises.stat(dir).catch(() => null))?.isDirectory();
  const hasTool = async (dir) => await answers(dir) && !!await toolOf(dir);

  const launch = launcher({ claudeProgram, planClaude });

  async function state() {
    const { folders, folder, usesTool, model, isAuto } = chosen();
    const why = haltedNow() ? 'All starts are stopped, so Claude is not asked.' : launch([]).error || '';
    return {
      folders: await Promise.all(folders.map(async ({ path: dir, name }) => ({ path: dir, name, hasTool: await hasTool(dir) }))),
      folder: folder?.path ?? null, usesTool, model, models: MODELS.map((one) => ({ ...one })), isAuto, canAnswer: !why, why,
    };
  }

  async function set({ folder, usesTool, model, isAuto }) {
    if (folder !== undefined && !chosen().folders.some((one) => one.path === folder)) throw new Refused('This folder is not one of the knowledge folders.');
    if (model !== undefined && !MODELS.some((one) => one.id === model)) throw new Refused('This model cannot be chosen here.');
    for (const value of [usesTool, isAuto]) if (value !== undefined && typeof value !== 'boolean') throw new Refused('This can only be on or off.');
    const dir = folder ?? chosen().folder?.path;
    if (usesTool && !dir) throw new Refused('There is no knowledge folder yet.');
    if (usesTool && !await hasTool(dir)) throw new Refused('This folder has no search tool (_kb/kb.py).');
    const now = chosen(); // read again: another window can have changed it while the disk was looked at
    const toolFolders = now.toolFolders.filter((one) => usesTool === undefined || one !== dir);
    if (usesTool) toolFolders.push(dir);
    const stored = getSetting(ASK_NOTES) || {};
    setSetting(ASK_NOTES, { ...(folder ?? stored.folder ? { folder: folder ?? stored.folder } : {}), toolFolders, model: model ?? now.model, isAuto: isAuto ?? now.isAuto });
    return state();
  }

  // --- A question ---

  function questionIn(data) {
    const question = typeof data.question === 'string' ? data.question.replace(/\0/g, '').trim() : '';
    if (!question) throw new Refused('There is no question yet.');
    if (question.length > MOST_QUESTION) throw new Refused(`The question is too long: ${MOST_QUESTION} characters at most.`);
    return question;
  }

  function folderNow() {
    const now = chosen();
    if (!now.folder) throw new Refused('There is no knowledge folder yet.');
    return now;
  }

  function windowOf(sender) {
    const known = windows.get(sender.id);
    if (known) return known;
    const mine = {
      found: new Map(), // of the last finds: question → Map(path → the numbers of the lines that match it)
      folder: null,     // the one that was asked last
      latest: 0,        // the number of the question that is wanted now
      answerer: createAnswerer({
        launch, spawn, env, log, haltedNow, vetoed, later, used,
        record: { dir: driverStore.paths().dir },
        end: (child) => custody.endChild(child),
        forget: (pid) => custody.unregister(pid),
        tell: (event) => { if (!sender.isDestroyed()) sender.send('ask-notes-said', event); },
      }),
    };
    windows.set(sender.id, mine);
    const gone = () => { if (windows.get(sender.id) !== mine) return; windows.delete(sender.id); mine.answerer.close(); };
    sender.once('destroyed', gone);
    sender.once('render-process-gone', gone);
    return mine;
  }

  async function find(data, sender) {
    const question = questionIn(data);
    const { folder, usesTool } = folderNow();
    let tool = null;
    let why = ''; // the tool that was allowed is not asked
    if (usesTool && haltedNow()) why = 'All starts are stopped, so the search tool of this folder was not run.';
    else if (usesTool && !await answers(folder.path)) why = SILENT;
    else if (usesTool && !(tool = await toolOf(folder.path))) why = 'The search tool of this folder (_kb/kb.py) is not there any more.';
    const found = await findNotes({
      question, files: folder.files, read: knowledge.read, findRows, log,
      run: tool && ((text) => runTool({ execFile, tool, dir: folder.path, question: text, env, programs })),
    });
    if (why) found.why = `${why} Switchboard looked itself.`;
    if (isOver || sender.isDestroyed()) return found;
    // By question: a slow find can end after that of a later question.
    const { found: finds } = windowOf(sender);
    finds.delete(question);
    finds.set(question, new Map(found.notes.map((note) => [note.path, note.lines.map((one) => one.n)])));
    if (finds.size > MOST_FINDS) finds.delete(finds.keys().next().value);
    // It can have gone since it was read last. That is the reason then, whatever is said of its tool.
    if (!found.notes.length && (['missing', 'failed'].includes(folder.state) || !await isThere(folder.path))) found.why = SILENT;
    if (!found.notes.length && !found.why && knowledge.isReading()) found.why = 'The notes are still being read. Try again in a moment.';
    return found;
  }

  function ask(data, sender) {
    const question = questionIn(data);
    const { folder, model } = folderNow();
    const isFollowUp = data.isFollowUp === true;
    const at = new Map(folder.files.map((file) => [file.path, file]));
    const notes = [...new Set(Array.isArray(data.notes) ? data.notes : [])].filter((file) => at.has(file)).slice(0, MOST_NOTES).map((file) => at.get(file));
    const mine = windowOf(sender);
    const matched = mine.found.get(question) || new Map();
    mine.folder = folder.path;
    const askId = mine.latest = ++lastId;

    async function prepare({ given, before, earlier }) {
      const words = searchWords(question);
      const weights = new Map(words.map((word) => [word, 1]));
      const older = [...earlier.keys()].reverse().filter((file) => at.has(file) && !notes.includes(at.get(file)));
      const texts = [];
      for (const file of [...notes, ...older.map((one) => at.get(one))].slice(0, MOST_NOTES)) {
        const got = await knowledge.read(file.path);
        if (!got.ok) continue;
        const lines = linesOf(got.content);
        const own = aboutOf(lines);
        const now = matched.get(file.path)?.length ? matched.get(file.path) : matchingLines(lines, weights, own.body);
        const had = given.get(file.path);
        texts.push({
          path: file.path, rel: file.rel, title: own.title || file.title, about: own.about, content: got.content,
          matches: [...new Set([...now, ...(earlier.get(file.path) || [])])],
          version: got.modified, had: had?.version === got.modified ? had.lines : undefined, // changed since: given anew
        });
      }
      if (notes.length && !texts.length && !given.size) throw new Error('none of the notes');
      const { message, gave } = messageFor({ question, notes: texts, before, words, knows: given.size > 0, mark: crypto.randomBytes(6).toString('hex') });
      return { message, notes: texts, gave: texts.filter((one) => gave.has(one.path)).map(({ path: file, version }) => ({ path: file, version, lines: gave.get(file) })) };
    }

    /** The places under the answer, or else those in it, whose lines are there. */
    async function sourcesOf(block, text) {
      const { files } = knowledge.list().folders.find((one) => one.path === folder.path) || { files: [] };
      const named = placesIn(block, files, folder.path);
      const places = [];
      const counts = new Map();
      for (const { path: file, n, to } of (named.length ? named : placesIn(text, files, folder.path))) {
        if (places.length >= MOST_SOURCES) break;
        if (!counts.has(file)) { const got = await knowledge.read(file); counts.set(file, got.ok ? linesOf(got.content).length : 0); }
        if (n <= counts.get(file)) places.push({ path: file, n, to: Math.min(to, counts.get(file)) });
      }
      return places;
    }

    // After the page has its number: what comes of it is told by that.
    setImmediate(() => {
      if (isOver || sender.isDestroyed()) return;
      if (mine.latest !== askId) { sender.send('ask-notes-said', { askId, kind: 'stopped' }); return; } // ended, or asked again, in the same moment
      if (!notes.length && !isFollowUp) {
        mine.answerer.end();
        sender.send('ask-notes-said', { askId, kind: 'done', text: 'No note was found for this question.', sources: [], found: false });
        return;
      }
      mine.answerer.ask({ askId, question, folder: folder.path, model, isFollowUp, prepare, sourcesOf, isThere: () => isThere(folder.path), nameOf: (file) => spelling(path.resolve(folder.path, file)) });
    });
    return { askId };
  }

  /** Where a full session starts: in the project the folder belongs to, for that is where New session starts. */
  function startFolder(dir) {
    const known = projectFolders();
    const own = known.find((one) => spelling(one) === spelling(dir));
    if (own) return own;
    const isPlace = (one) => spelling(one) !== spelling(home) && path.dirname(one) !== one; // nor all of a drive
    return known.filter((one) => isPlace(one) && isInside(spelling(one), spelling(dir))).sort((a, b) => b.length - a.length)[0] || dir;
  }

  function full(data, sender) {
    const question = questionIn(data);
    const answer = typeof data.answer === 'string' ? data.answer.replace(/\0/g, '').slice(0, MOST_ANSWER) : '';
    // An answer belongs to the folder it is from, also when another one was chosen since.
    const { folder: now } = folderNow();
    const asked = answer.trim() && chosen().folders.find((one) => one.path === windows.get(sender.id)?.folder);
    const folder = asked || now;
    const at = new Set(folder.files.map((file) => file.path));
    const sources = (Array.isArray(data.sources) ? data.sources : [])
      .filter((one) => at.has(one?.path) && Number.isSafeInteger(one.n) && one.n > 0).slice(0, MOST_SOURCES).map(({ path: file, n }) => ({ path: file, n }));
    return {
      folder: startFolder(folder.path),
      prompt: fullSessionPrompt({
        question, sources, folder: folder.path,
        answer,
        readme: folder.files.find((file) => file.rel.toLowerCase() === 'readme.md')?.path,
      }),
    };
  }

  const verbs = {
    state, set, find, ask, full,
    stop: (data, sender) => { windows.get(sender.id)?.answerer.stop(data.askId); return {}; },
    end: (_data, sender) => {
      const mine = windows.get(sender.id);
      if (mine) { mine.latest = 0; mine.folder = null; mine.found.clear(); mine.answerer.end(); }
      return {};
    },
  };

  ipcMain.handle('ask-notes', async (event, verb, data) => {
    if (isOver || !Object.hasOwn(verbs, verb)) return { ok: false, error: 'Switchboard cannot do this now.' };
    try {
      return { ok: true, ...await verbs[verb](data && typeof data === 'object' ? data : {}, event.sender) };
    } catch (err) {
      if (err instanceof Refused) return { ok: false, error: err.message };
      log.warn(`[ask-notes] ${verb} failed: ${err.code || err.name}`); // not its message, which can have the question
      return { ok: false, error: 'This did not work. The log says why.' };
    }
  });

  return {
    /** Before a quit: nothing is started after it. */
    shutdown() {
      isOver = true;
      for (const { answerer } of windows.values()) answerer.close();
      windows.clear();
    },
  };
}

module.exports = { registerAskNotes, forgetTool, ASK_NOTES, MODELS };
