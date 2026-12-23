'use strict';

// `npm run smoke -- --long-day <rounds>`: a day without a quit, in some minutes. Not part of CI.
//
// The steps of the rounds (rounds.js) leave the app as they found it, and what
// they start they also delete. A day is not so tidy, so this does more: each
// round an old session is opened, prints thousands of lines and is stopped;
// a task runs and its log is looked at; other files are opened beside a session.
// Every 5th round a session dies by itself, and a window comes, shows a session
// and the grid, and goes, every second time with its session still running.
//
// The same sessions and windows are open at each look, so what is more than at
// the look before belongs to something that has ended. That is allowed for the
// list of sessions (it gets no longer here) and for caches that have an end:
// the table says how much came with every 20 rounds in the second half, when
// those are full.
//
// 200 rounds take about 12 minutes: a session ends only when its program has.

const fs = require('fs');
const path = require('path');
const { sleep } = require('./app');
const { openOlder, programs, isAlive } = require('./checks');
const { makeTranscript } = require('./transcripts');
const { preparePage, measurePage, measureMain, alive, heapSnapshot, trend } = require('./measure');
const { grownLists } = require('./growth');
const rounds = require('./rounds');

const { OPEN, LISTED, idOf, folderOf } = rounds;
const DYING = 40;        // sessions that die, listed after the others
const LINES = 3000;      // that each session and each task prints
const TASKS = 25;        // in each of the two folders
const FILES = 60;
const PROJECTS = ['harbor', 'lighthouse'];

function fill(run) {
  rounds.fill(run);
  for (let n = LISTED; n < LISTED + DYING; n++) {
    fs.writeFileSync(path.join(folderOf(run, 'harbor'), `${idOf(n)}.jsonl`),
      makeTranscript({ sessionId: idOf(n), cwd: run.harbor, title: `Raft ${n} of the fleet`, startMs: Date.now() - (n + 1) * 1800000 }));
  }
  const numbered = path.join(__dirname, 'numbered.js');
  for (const name of PROJECTS) {
    fs.mkdirSync(path.join(run[name], '.vscode'));
    fs.writeFileSync(path.join(run[name], '.vscode', 'tasks.json'), JSON.stringify({
      version: '2.0.0',
      tasks: Array.from({ length: TASKS }, (_, i) => ({ label: `load ${i}`, type: 'process', command: process.execPath, args: [numbered, '1', String(LINES), '0'] })),
    }));
    fs.mkdirSync(path.join(run[name], 'notes'));
    for (let i = 0; i < FILES; i++) fs.writeFileSync(path.join(run[name], 'notes', `note-${i}.md`), `# Note ${i}\n\n${'The gate is red.\n'.repeat(200)}`);
  }
}

const HELPERS = `Object.assign(smoke, {
  /** The last lines on screen: to read all of a terminal unpacks what is packed. */
  endOf(terminal) {
    const buffer = terminal?.buffer.active;
    if (!buffer) return '';
    const end = buffer.baseY + buffer.cursorY + 1;
    return Array.from({ length: Math.min(6, end) }, (_, i) => buffer.getLine(end - 1 - i)?.translateToString(true)).join('\\n');
  },
  async print(id) {
    await smoke.until('its program', () => smoke.endOf(openSessions.get(id)?.terminal).includes('stand-in ready'));
    window.api.sendInput(id, 'lines ${LINES} 0\\r');
    await smoke.until('its lines', () => smoke.endOf(openSessions.get(id)?.terminal).includes('printed to ${LINES}.'), 15000);
  },
  async end(id) {
    if (!await stopSessionForArchive(id)) throw new Error('it did not stop');
    await smoke.until('its program to be gone', async () => !(await window.api.getActiveSessions()).includes(id));
  },
});
0`;

function daySteps({ run, page, app }) {
  const j = JSON.stringify;
  const inPage = (body, where = page) => where.eval(`(async () => { const { until, to, print, end, endOf } = smoke; ${body} })()`, 40000);
  const oldOne = (n) => idOf(OPEN + n % (LISTED - OPEN));
  return [
    ['old session', (n) => inPage(`smoke.tab('sessions'); await to(${j(oldOne(n))}); await print(${j(oldOne(n))}); await end(${j(oldOne(n))});`)],
    ['task', (n) => inPage(`
      const folder = ${j(run[PROJECTS[n % 2]])}, label = 'load ${(n >> 1) % TASKS}';
      let answer = await window.api.startTask(folder, label, {});
      if (answer?.needsConfirmation) answer = await window.api.startTask(folder, label, { confirmed: true, fingerprint: answer.confirmation.fingerprint });
      if (answer?.refused || answer?.needsConfirmation) throw new Error('it was not started');
      await showTaskLog(folder, label);
      await until('its end', async () => (await window.api.getTaskRun(folder, label)).state === 'exited');
      await until('its lines in the log', () => endOf(taskLogViews.get(taskViewKey(folder, label))?.terminal).includes('exited'));
      await to(${j(idOf(0))});`)],
    ['other file', (n) => inPage(`
      const id = ${j(idOf(n % (OPEN - 2)))};
      await to(id);
      await openFileInPanel(id, ${j(path.join(run[PROJECTS[n % 2]], 'notes', `note-${(n >> 1) % FILES}.md`))});
      await until('the file', () => smoke.seen('#file-panel-viewer'));
      document.querySelector('.fp-files-btn').click();
      await until('it to close', () => !document.getElementById('file-panel').classList.contains('open'));`)],
    ['one dies', async (n) => {
      if (n % 5) return;
      const id = idOf(LISTED + (n / 5 - 1) % DYING);
      await inPage(`await to(${j(id)}); await print(${j(id)}); window.api.sendInput(${j(id)}, 'fail\\r');
        await until('it to die', () => openSessions.get(${j(id)})?.closed); await to(${j(idOf(0))});
        ${n % 10 ? `await until('Dismiss', () => isRowDismissible(${j(id)})); dismissRow(sessionMap.get(${j(id)}));` : ''}`); // every second one stays, to be read
    }],
    ['window', async (n) => {
      if (n % 5) return;
      const id = oldOne(n + 90);
      await page.eval('window.api.newWindow()');
      const extra = (await app.windows(4)).at(-1);
      try {
        await openOlder(extra);
        await extra.eval(rounds.HELPERS);
        await extra.eval(HELPERS);
        await extra.waitFor('the session in the list', `sessionMap.has(${j(id)})`, 10000);
        await inPage(`await to(${j(id)}); await print(${j(id)}); toggleGridView(); await until('the card', () => document.querySelector('.grid-card')); toggleGridView();
          ${n % 10 ? `await end(${j(id)});` : ''}`, extra);
      } finally { await app.closeWindow(extra); }
      if (n % 10 === 0) await inPage(`await to(${j(id)}); await until('it to be here', () => openSessions.get(${j(id)}) && !openSessions.get(${j(id)}).opening); await end(${j(id)}); await to(${j(idOf(0))});`);
    }],
  ];
}

// All that has listeners in the main process: how many in all, and the one event with the most.
const EMITTERS = `(() => {
  let sum = 0, most = 0, which = '';
  for (const it of all) {
    try {
      for (const name of it.eventNames()) {
        const n = it.listenerCount(name);
        sum += n;
        if (n > most) { most = n; which = it.constructor.name + ' ' + String(name); }
      }
    } catch { /* the prototype itself */ }
  }
  return { sum, most, which };
})()`;

/** How long the page needs to answer: the middle of some tries, in ms. */
const ANSWERS = `(async () => {
  const middle = async (what, tries = 9) => {
    const took = [];
    for (let i = 0; i < tries; i++) { const from = performance.now(); await what(i); took.push(performance.now() - from); }
    return Math.round(took.sort((a, b) => a - b)[tries >> 1] * 10) / 10;
  };
  return {
    'answer list': await middle(() => { refreshSidebar(); document.body.offsetHeight; }),
    'answer switch': await middle(async (i) => { await smoke.to(i % 2 ? '${idOf(1)}' : '${idOf(0)}'); document.body.offsetHeight; }),
    'answer main': await middle(() => window.api.getActiveSessions()),
  };
})()`;

async function look(run, app, main) {
  const values = {};
  const put = (group, got) => { for (const [name, value] of Object.entries(got)) if (typeof value === 'number') values[`${group}.${name}`] = value; };
  put('main', await measureMain(main, { pid: app.child.pid, dataDir: run.data }));
  put('main', await main.eval(rounds.MORE_OF_MAIN));
  const { sum, most, which } = await alive(main, 'process.getBuiltinModule("events").prototype', EMITTERS);
  put('main', { 'listeners of all': sum, 'most on one event': most, threads: rounds.threadsOf(app.child.pid) });
  put('data folder', rounds.filesOf(run.data));
  for (const [i, page] of app.pages.entries()) {
    const name = `window ${i + 1}`;
    put(name, await measurePage(page));
    // What a terminal keeps of its lines is outside the heap.
    const { backingStorageSize } = await page.send('Runtime.getHeapUsage');
    if (backingStorageSize !== undefined) put(name, { buffersMB: Math.round(backingStorageSize / 104857.6) / 10 });
    if (i === 0) put(name, await page.eval(ANSWERS, 60000));
  }
  values['programs that run'] = programs(run).filter(({ pid }) => isAlive(pid)).length;
  return { values, which };
}

/** One row for each number: what came with every 20 rounds, in the second half of the looks. */
function table(looks, every) {
  const names = [...new Set(looks.flatMap((one) => Object.keys(one.values)))];
  return names.map((name) => {
    const values = looks.map((one) => one.values[name] ?? 0);
    const { perRound, grows } = trend(values.slice(looks.length >> 1));
    return { name, values, per20: Math.round(perRound * 20 / every * 100) / 100, grows };
  });
}

async function runChecks(run, out, results) {
  const { rounds: count, every, snapshots } = run.endurance;
  const note = (outcome, name, text = '') => { results.push({ name, outcome }); console.log(`${outcome} ${name}${text}`); };
  const { app, main, page, others, projectId, actions } = await rounds.open(run, out);
  for (const one of app.pages) await one.eval(HELPERS);
  const plan = [...rounds.steps({ run, page, others, projectId, actions }), ...daySteps({ run, page, app })];
  const looks = [];
  const failures = [];
  const grown = {};
  const from = Date.now();
  for (let n = 1; n <= count; n++) {
    for (const [name, body] of plan) {
      run.now = `round ${n}, ${name}`;
      try { await body(n); } catch (err) {
        app.assertRunning();
        failures.push(`${run.now}: ${err.message.split('\n')[0]}`);
        if (failures.length > 5) continue;
        console.log(`NOTE ${failures.at(-1)}`);
        await page.screenshot(path.join(out, `90-step-${failures.length}.png`)).catch(() => {});
        await page.eval(`(() => { document.querySelectorAll('.app-dialog-overlay').forEach((el) => el.remove()); if (gridViewActive) toggleGridView(); smoke.tab('sessions'); clearSearch(); })()`).catch(() => {});
      }
    }
    if (n % every) continue;
    run.now = `the look after round ${n}`;
    await page.eval(`smoke.to(${JSON.stringify(idOf(0))})`);
    await sleep(2500); // what ends a moment after the last click
    const { values, which } = await look(run, app, main);
    looks.push({ n, values });
    grown['the main process'] = await grownLists(main);
    for (const [i, one] of app.pages.entries()) grown[`window ${i + 1}`] = await grownLists(one);
    if (snapshots && [looks[0].n * 2, count].includes(n)) {
      await heapSnapshot(page, path.join(out, `page-${n}.heapsnapshot`));
      await heapSnapshot(main, path.join(out, `main-${n}.heapsnapshot`));
    }
    fs.writeFileSync(path.join(out, 'long-day.json'), JSON.stringify({ every, looks, grown, failures }, null, 1));
    console.log(`round ${n}, ${Math.round((Date.now() - from) / 1000)} s, most listeners: ${which}`);
  }
  const always = /\.(heapMB|buffersMB|memoryMB|pagesMB|nodes|listeners\w*|listeners of all|most on one event|timers|terminals|handles|watches|children|entries|answer \w+)$/;
  const rows = table(looks, every);
  console.log(`\n${'after round'.padEnd(34)}${looks.map(({ n }) => String(n).padStart(8)).join('')}   per 20`);
  for (const { name, values, per20, grows } of rows) {
    if (grows || always.test(name)) console.log(`${name.slice(0, 33).padEnd(34)}${values.map((value) => String(value).padStart(8)).join('')}${String(per20).padStart(9)}${grows ? '  grows' : ''}`);
  }
  for (const [where, lists] of Object.entries(grown)) for (const { kind, sizes, last } of lists) console.log(`${where}: a ${kind} ${sizes.join(' > ')}, the newest: ${last}`);
  if (failures.length) note('FAIL', 'every step comes to its end', `: ${failures.length} did not, ${failures.slice(0, 6).join(' | ')}`);
  const errors = app.takeErrors();
  if (errors.length) note('FAIL', 'no page reports an error', `: ${errors.length}, ${[...new Set(errors.map((e) => e.split('\n')[0]))].slice(0, 8).join(' | ')}`);
  const more = rows.filter((one) => one.grows).length;
  note(more ? 'NOTE' : 'PASS', `nothing grows in ${count} rounds`, more ? `: ${more} do` : '');
  main.ws.terminate(); // or its debugger waits for it at the end
}

module.exports = { projects: rounds.projects, fill, runChecks, table };
