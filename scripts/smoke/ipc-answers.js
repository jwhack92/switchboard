'use strict';

// A set of its own with `--all`: every question a page can ask the main process, asked with what no
// page should send. Each has to be answered: not thrown back, soon, and with less than a megabyte.
// What a page only tells (ipcRenderer.send) must not make a fault. Alone: npm run smoke -- --ipc-answers
//
// The questions are read from the text of preload.js, so a new one is asked as well. To see every
// answer: SMOKE_ANSWERS=<file> has them written there, one line of JSON each.

const fs = require('fs');
const path = require('path');
const { App, PATIENCE } = require('./app');
const { openOlder, row, says, newWindow, createChecks } = require('./checks');
const { SESSIONS, writeTranscripts } = require('./transcripts');
const { questionsOf } = require('./questions');

const GONE = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd'; // no session, project, track or schedule has it
const SOON_MS = 5000;
// A page of a transcript is a megabyte (transcript-tail.js) and the line it began in. What came in may go back.
const MOST_BYTES = 1.25 * 1024 * 1024;
const LONG = 3000000;

// Left out: they end or cover the app, or open a box of the system that nobody here can close.
const NOT_ASKED = new Set(['restartProgram', 'updaterInstall', 'updaterCheck', 'browseFolder', 'addKnowledgeFolder', 'toggleFullScreen', 'newWindow', 'reopenClosedWindow',
  'diagOpenFolder', 'openMainLog', 'showLog', 'reloadAfterCrash', 'pasteHere', 'refreshStats', 'getUsage', 'sessionDragStart',
  'openPath', 'diagCapture', // the file manager; a picture of the window for each
  'reportScheduleNotStarted']); // a fault is what it is for
// Of the questions with an action: its actions, but for those that open such a box.
const ACTIONS = {
  nextMessages: ['all', 'add', 'edit', 'remove', 'move', 'pause', 'goOn', 'sendNow', 'follow', 'nothing'],
  sessionAttempts: ['list', 'plan', 'make', 'look', 'diff', 'others', 'remove', 'forget', 'stop', 'nothing'],
  gitLand: ['look', 'merge', 'merges', 'undo', 'behind', 'fetch', 'stop', 'stop-fetch', 'nothing'],
  gitWorktrees: ['list', 'details', 'size', 'check', 'merged', 'remove', 'prune', 'plan', 'add', 'stop', 'nothing'],
  startSets: ['list', 'counts', 'folders', 'save', 'rename', 'remove', 'remove-entry', 'move-entry', 'set-entry', 'add-session', 'add-new', 'undo', 'start', 'stop', 'state', 'answer', 'not-started', 'nothing'],
  savedPrompts: ['list', 'save', 'duplicate', 'move', 'remove', 'restore', 'values', 'nothing'],
  settingsCarry: ['contents', 'compare', 'import', 'undo', 'undo-info', 'close', 'nothing'],
};

const nowhere = path.resolve('/no-such-folder-here', 'nothing.txt');
/** What is given: the same thing in every place. As expressions for the page, a long text does not go there each time. */
const BAD = {
  nothing: 'undefined', null: 'null', 'a number': '42', 'an object': '({})', 'a list': '[]', 'an empty text': '""', yes: 'true',
  'an id that is gone': JSON.stringify(GONE), 'a path that is not there': JSON.stringify(nowhere),
  'a list of wrong things': '[null, 42, {}]',
};
// For the end: some of it is kept, and is then in the answers to other questions.
const VERY_LONG = { 'a very long text': `"x".repeat(${LONG})` };

/** In the page: asks one and says how it went. */
const ASK = `window.smokeAsk = async (name, args, ms) => {
  const from = performance.now();
  let timer;
  const over = new Promise((done) => { timer = setTimeout(done, ms, { how: 'no answer' }); });
  const answer = (async () => window.api[name](...args))().then((given) => {
    let text = '';
    try { text = JSON.stringify(given) || ''; } catch { /* nothing that JSON has a form for */ }
    return { how: 'answered', bytes: text.length, says: text.slice(0, 160) };
  }, (err) => ({ how: 'thrown', says: String(err && err.message).slice(0, 300) }));
  const got = await Promise.race([answer, over]);
  clearTimeout(timer);
  return { ...got, ms: Math.round(performance.now() - from) };
};
window.smokeAskAll = async (calls, ms) => {
  const out = [];
  for (const { name, given, args, tells } of calls) {
    const got = await smokeAsk(name, args, ms);
    // Main takes what is sent in the order it came: by this answer it has met it.
    if (tells) for (const fault of await window.api.getMainFaults()) { got.how = 'fault'; got.says = fault.firstLine; await window.api.clearMainFault(fault.id); }
    out.push({ name, given, ...got });
  }
  return out;
}; 0`;

function fill(run) { writeTranscripts(run.home, run, Date.now()); }

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const questions = questionsOf(fs.readFileSync(path.join(__dirname, '..', '..', 'preload.js'), 'utf8')).filter(({ name }) => !NOT_ASKED.has(name));
  const keep = process.env.SMOKE_ANSWERS;
  if (keep) fs.writeFileSync(keep, '');

  /** ahead: what is right in front of the wrong things, as expressions. */
  async function ask(which, ahead = [], bad = BAD) {
    const calls = which.flatMap(({ name, takes, rest, tells }) => (rest ? ACTIONS[name].map((action) => [JSON.stringify(action)]) : [[]])
      .flatMap((action) => {
        const right = [...action, ...ahead];
        const left = (rest ? 5 : takes) - right.length;
        if (left <= 0 && (ahead.length || takes)) return [];
        return Object.entries(left > 0 ? bad : { nothing: 'undefined' }).map(([given, one]) => (
          `{ name: ${JSON.stringify(name)}, tells: ${!!tells}, given: ${JSON.stringify([...action, ...ahead.map(() => 'right'), given].join(', '))}, args: [${[...right, ...Array(Math.max(left, 0)).fill(one)].join(', ')}] }`));
      }));
    const wrong = [];
    for (let i = 0; i < calls.length; i += 40) {
      const got = await page.eval(`smokeAskAll([${calls.slice(i, i + 40).join(',\n')}], ${SOON_MS * PATIENCE})`, 40 * SOON_MS * PATIENCE);
      if (keep) fs.appendFileSync(keep, got.map((one) => JSON.stringify(one) + '\n').join(''));
      for (const one of got) {
        if (one.how !== 'answered') wrong.push(`${one.name}(${one.given}): ${one.how}${one.says ? `, ${one.says}` : ''}`);
        else if (one.bytes > MOST_BYTES + (one.given.includes('long') ? 3 * LONG : 0)) wrong.push(`${one.name}(${one.given}): ${one.bytes} bytes`);
      }
    }
    if (wrong.length) throw new Error(`${wrong.length} of ${calls.length}: ${wrong.slice(0, 12).join('; ')}`);
  }

  await check('the app starts, and a session runs', async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await openOlder(page);
    await page.click(`${row(SESSIONS.short)} .session-summary`, 'the row of the session');
    await says(page, SESSIONS.short.id, 'stand-in ready');
    await page.eval(ASK);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('every question is answered, whatever is asked', () => ask(questions));
  // With a session exportHistory asks where to, in a box of the system.
  await check('also when the session is there and the rest is wrong', () => ask(questions.filter(({ name, first }) => name !== 'exportHistory' && /session|^id$/i.test(first)), [JSON.stringify(SESSIONS.long.id)]));
  await check('also when the folder is there and the rest is wrong', () => ask(questions.filter(({ first }) => /path|folder|source/i.test(first)), [JSON.stringify(run.harbor)]));

  const reads = questions.filter(({ name, tells, rest }) => !tells && !rest && /^(get|list|read|session|search|gitGraph|agents|find|complete|folder|project)/.test(name));
  const own = JSON.stringify(SESSIONS.long.id);

  await check('two of the same question at once both have their answer', async () => {
    const silent = await page.eval(`Promise.all(${JSON.stringify(reads.map(({ name }) => name))}.flatMap((name) => [name, name])
      .map((name) => smokeAsk(name, [${own}], ${4 * SOON_MS * PATIENCE}).then((got) => (got.how === 'answered' ? '' : name + ': ' + got.how + ' ' + got.says)))).then((all) => all.filter(Boolean))`, 5 * SOON_MS * PATIENCE);
    if (silent.length) throw new Error(silent.join('; '));
  });

  await check('a window that closes while it is answered harms nobody', async () => {
    await newWindow(page);
    const second = (await app.windows(2)).find((one) => one !== page);
    await second.eval(ASK);
    await second.eval(`${JSON.stringify(reads.map(({ name }) => name))}.forEach((name) => smokeAsk(name, [${own}], 1000)); 0`);
    await app.closeWindow(second);
    const got = await page.eval(`smokeAsk('readSessionJsonl', [${own}], ${SOON_MS * PATIENCE})`);
    if (got.how !== 'answered') throw new Error(`the other window: ${got.how}`);
  });

  await check('a failure that no part of the page tells of is in the status bar', async () => {
    await page.key('Shift', { code: 'ShiftLeft', keyCode: 16 }); // only what the user has just asked for is told
    await page.eval(`Promise.reject(new Error("Error invoking remote method 'toggle-star': SqliteError: database or disk is full")); 0`);
    await page.waitFor('the line', `document.getElementById('status-bar-note').textContent.includes('That may not have worked. The disk is full.')`);
    app.takeErrors(); // the rejection itself, which is meant
    await picture();
  });

  await check('also with a very long text', async () => {
    await ask(questions, [], VERY_LONG);
    await ask(questions.filter(({ name, first }) => name !== 'exportHistory' && /session|^id$/i.test(first)), [JSON.stringify(SESSIONS.long.id)], VERY_LONG);
    await ask(questions.filter(({ first }) => /path|folder|source/i.test(first)), [JSON.stringify(run.harbor)], VERY_LONG);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse' }, fill, runChecks, totalMs: 240000 };
