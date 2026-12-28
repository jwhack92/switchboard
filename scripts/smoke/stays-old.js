'use strict';

// A set of its own with `--all`: does a window show what main knows? Three windows, sessions
// that work, ask, answer, end and move at random, and windows that are hidden, shown and
// loaded anew in between. A second after each step every window that can be seen has to show
// what main has, and one that cannot has to have told of a question. Then the same while no
// watch on a folder tells anything: a minute later it has to be right all the same.
// Alone: npm run smoke -- --stays-old [--seed N] [--steps N]
//
// WRONG compares inside the page: what stands in its rows, its header and its bars, with what
// the same rules (session-state.js) make of an answer that main gives just then.

const fs = require('fs');
const path = require('path');
const { App, PATIENCE, waitFor, sleep } = require('./app');
const { row, shown, openOlder, newWindow, programs, screenOf, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const js = JSON.stringify;
const TITLES = ['Paint the pier', 'Mend the net', 'Count the gulls', 'Clean the lamp', 'Tar the boat'];
const SESSIONS = TITLES.map((title, i) => ({ id: `${String(i + 1).repeat(8)}-aaaa-4aaa-8aaa-aaaaaaaaaaaa`, title }));
const RIGHT_AFTER_MS = 1000;
const SILENT_MOST_MS = 60000;
/** Main tells of the context of a session that works every 15 s, not more often (ctx-watch.js METER_EVERY_MS). */
const HELD_BACK = / context: /;
const after = (flag, otherwise) => (process.argv.includes(flag) ? Number(process.argv[process.argv.indexOf(flag) + 1]) : otherwise);

/** What the window shows wrongly now, as a list of sentences. */
const WRONG = `(async () => {
  const [signals, active, stops, owners] = await Promise.all([api.getSessionSignals(), api.getActiveSessions(), api.getStopStates(), api.getSessionOwners()]);
  const running = active.filter((id) => handoffRt.cache.has(id) || !signals[id]?.isTerminal);
  const meters = new Map(await Promise.all(running.map(async (id) => [id, (await api.readCtxState(id))?.sidecar?.total_input_tokens])));
  const answer = await api.getProjectLists();
  const saved = new Map((typeof answer === 'string' ? JSON.parse(answer) : answer).allProjects.flatMap((p) => p.sessions).map((s) => [s.sessionId, s]));
  const me = _getMyWindowId(), nowMs = Date.now(), wrong = [];
  const same = (what, shown, main) => { if (shown !== main) wrong.push(what + ': shows ' + JSON.stringify(shown) + ', main has ' + JSON.stringify(main)); };
  const stateOf = (id) => SessionState.sessionStateOf({ signals: signals[id] || null, alive: !!signals[id]?.live || active.includes(id), responseReady: responseReadySessions.has(id), nowMs });
  for (const item of document.querySelectorAll('#sidebar-content .session-item')) {
    const id = item.dataset.sessionId, st = stateOf(id), name = id.slice(0, 4);
    same(name + ' state', item.querySelector('.session-state').title, SessionState.stateText(st));
    const pill = SessionState.pillFor(st);
    same(name + ' pill', item.querySelector('.session-pill').hidden ? '' : item.querySelector('.pill-text').textContent, pill ? pill.text : '');
    same(name + ' runs', item.classList.contains('has-running-pty'), active.includes(id));
    same(name + ' is in another window', item.classList.contains('owned-elsewhere'), owners[id] != null && owners[id] !== me);
    const s = saved.get(id);
    if (s) {
      same(name + ' messages', sessionMap.get(id).messageCount, s.messageCount);
      same(name + ' name', item.querySelector('.session-summary').textContent, cleanDisplayName(SessionChains.titleOf(s)));
      const ago = SidebarModel.ageText(new Date(s.modified).getTime(), nowMs), was = SidebarModel.ageText(new Date(s.modified).getTime(), nowMs - 31000);
      if (![ago, was].includes(item.querySelector('.session-time').textContent)) same(name + ' last use', item.querySelector('.session-time').textContent, ago);
    }
    if (meters.has(id)) {
      same(name + ' context', handoffRt.cache.get(id)?.sidecar?.total_input_tokens ?? null, meters.get(id) ?? null);
      if (meters.get(id)) same(name + ' context number', !!item.querySelector('.handoff-chip')?.textContent, true);
    }
  }
  // Put into the lists here, not read again, when sessions were only used (session-activity.js).
  const order = (projects) => projects.map((p) => [p.projectPath, ...p.sessions.map((s) => s.sessionId).filter((id) => saved.has(id))].join(' ')).join('; ');
  same('the order of the lists', order(cachedAllProjects), order((typeof answer === 'string' ? JSON.parse(answer) : answer).allProjects));
  for (const id of active) {
    if (!signals[id]?.isTerminal && saved.has(id) && !document.getElementById('si-' + id)) wrong.push(id.slice(0, 4) + ' runs and has no row');
    same(id.slice(0, 4) + ' tasks', JSON.stringify(sessionSignals.get(id)?.tasks ?? null), JSON.stringify(signals[id]?.tasks ?? null));
    same(id.slice(0, 4) + ' agents', JSON.stringify(sessionSignals.get(id)?.work ?? null), JSON.stringify(signals[id]?.work ?? null));
  }
  const line = document.getElementById('sidebar-countline');
  const counted = SessionState.countLine(Object.keys(signals).map(stateOf).filter((st) => st.state)), title = document.querySelector('.sidebar-tab[data-tab="sessions"]').title.split('\\n');
  if (line) same('the count', [...line.children].filter((el) => !['yours', 'shared'].includes(el.dataset.part)).map((el) => el.textContent).join(), counted.parts.filter((part) => SessionState.isAlarm(part.key)).map((part) => part.text).join());
  const asking = Object.values(signals).filter((entry) => SessionState.callsUser(entry, nowMs)).length;
  const button = document.getElementById('waiting-count-btn');
  same('the number that need you', button.hidden ? 0 : Number(/\\d+/.exec(button.textContent)?.[0]), asking);
  if (line) same('the number that run', Number(/(\\d+) running/.exec(title.at(-1))?.[1] || 0), active.length);
  if (activeSessionId && document.getElementById('terminal-header').style.display !== 'none') {
    same('the header', document.getElementById('terminal-header-status').textContent, stops.includes(activeSessionId) ? 'Did not stop' : active.includes(activeSessionId) ? 'Running' : 'Stopped');
  }
  return wrong;
})()`;

/** Answers from "Needs you" of this window, once the question can be read there. */
const ANSWER = (id) => `(async () => {
  for (const end = Date.now() + 8000; ;) {
    const row = (await api.getWaitingQuestions()).find((one) => one.sessionId === ${js(id)});
    const answer = row?.key ? await api.answerQuestion({ sessionId: row.sessionId, key: row.key, n: 1, asked: row.asked }) : { ok: false, why: 'the question cannot be read' };
    if (answer.ok) return;
    if (Date.now() > end) throw new Error(answer.why);
    await new Promise((done) => setTimeout(done, 100));
  }
})()`;

/** Remembers in the page which question it told of. */
const LISTEN = `if (!window.smokeTold) {
  window.smokeTold = [];
  const { question } = window.sessionAlerts;
  window.sessionAlerts.question = (id, ...rest) => { window.smokeTold.push(id); return question(id, ...rest); };
}`;

/** Numbers from a seed, so that a failure can be done again. */
function randomFrom(seed) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { below: (n) => Math.floor(next() * n), of: (list) => list[Math.floor(next() * list.length)] };
}

const SCHEDULE = (run) => path.join(run.harbor, '.claude', 'commands', 'schedule-look.md');

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'));
  fs.mkdirSync(path.join(run.home, 'AppData', 'Local', 'claude-ctx'), { recursive: true });
  fs.mkdirSync(path.join(run.harbor, '.claude', 'commands'), { recursive: true });
  fs.writeFileSync(SCHEDULE(run), '---\nname: Nightly look\ncron: 0 3 1 1 *\ncli:\n  allowed-tools: Read\n---\nLook at the tide.\n');
  for (const [i, session] of SESSIONS.entries()) {
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run.harbor, title: session.title, startMs: Date.now() - (i + 1) * 3600000, turns: 2 }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let main = null;
  let pages = [];
  const hidden = new Set();
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page: pages[0] }) });
  const ctxDir = path.join(run.home, 'AppData', 'Local', 'claude-ctx');
  const inMain = async (expression) => {
    const { result, exceptionDetails: thrown } = await main.send('Runtime.evaluate', { expression, returnByValue: true });
    if (thrown) throw new Error(thrown.exception?.description || thrown.text);
    return result.value;
  };

  const windowIds = new Map();
  /** Hides or shows a window from outside the page, as the taskbar does. */
  async function put(page, what) {
    // With the focus of the debugger (app.js) a page counts as seen, whatever its window does.
    if (what === 'hide') await page.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await inMain(`process.mainModule.require('electron').BrowserWindow.fromId(${windowIds.get(page)}).${what}()`);
    if (what === 'hide') hidden.add(page); else hidden.delete(page);
    await page.waitFor(`the window to be ${what === 'hide' ? 'hidden' : 'seen'}`, `document.hidden === ${what === 'hide'}`);
    if (what === 'show') await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  }

  const ask = (expression) => pages[0].eval(expression);
  const signalsOf = () => ask('api.getSessionSignals()');
  const alive = async () => Object.entries(await signalsOf()).filter(([, one]) => one.live).map(([id]) => id);
  const ownerOf = async (id) => {
    const owner = (await ask('api.getSessionOwners()'))[id];
    return pages.find((page) => windowIds.get(page) === owner) || null;
  };
  /** Types into a session as its window would, seen or not. */
  async function type(id, line) {
    const page = await ownerOf(id);
    if (!page) return false;
    await page.eval(`api.sendInput(${js(id)}, ${js(`${line}\r`)}); 0`);
    return true;
  }
  /** A fresh start of a session, in this window. */
  async function startIn(page, id) {
    if ((await alive()).includes(id)) await ask(`api.stopSession(${js(id)}, { wait: true })`);
    await page.waitFor('it to have ended', `!activePtyIds.has(${js(id)})`);
    await page.eval(`openSession(sessionMap.get(${js(id)}))`, 15000);
    await says(page, id, 'stand-in ready', 15000);
    await ask(`api.takeSessionBack(${js(id)})`);
  }
  const transcriptOf = (id) => path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor), `${id}.jsonl`);
  const write = (id, ...entries) => fs.appendFileSync(transcriptOf(id), entries.map((entry) => `${js({ sessionId: id, cwd: run.harbor, isSidechain: false, timestamp: new Date().toISOString(), ...entry })}\n`).join(''));
  let made = 0;
  const steps = {
    work: (id) => type(id, 'work'),
    rest: (id) => type(id, 'rest'),
    ask: (id) => type(id, 'ask'),
    answer: (id) => type(id, 'yes'),
    clear: (id) => type(id, '/clear'),
    fail: (id) => type(id, 'fail'),
    async stop(id) { await ask(`api.stopSession(${js(id)}, { wait: true })`); return true; },
    async aside(id, { of }) { await ask(`api.setSessionAside(${js(id)}, ${of(['{}', '{ untilMs: Date.now() + 3600000 }'])})`); return true; },
    async back(id) { await ask(`api.takeSessionBack(${js(id)})`); return true; },
    async rename(id, { below }) { await ask(`api.renameSession(${js(id)}, 'Boat ${below(1000)}')`); return true; },
    meter(id, { below }) {
      const session = { session_id: id, ts: Date.now() / 1000, total_input_tokens: 1000 * (20 + below(300)), context_window_size: 1000000, used_percentage: 10 };
      fs.writeFileSync(path.join(ctxDir, `${id}.json`), js(session));
      return true;
    },
    tasks(id, { below }) {
      const call = `toolu_old_${++made}`;
      const todos = Array.from({ length: 2 + below(6) }, (_, i) => ({ content: `Stone ${i}`, status: i ? 'pending' : 'in_progress', activeForm: '' }));
      write(id, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'TodoWrite', input: { todos } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'ok' }] }, toolUseResult: { newTodos: todos } });
      return true;
    },
    agent(id) {
      const call = `toolu_old_${++made}`;
      write(id, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: call, name: 'Agent', input: { description: 'Look at the tide', prompt: 'Look' } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call, content: 'started' }] }, toolUseResult: { status: 'async_launched', agentId: `a${made}`, description: 'Look at the tide' } });
      return true;
    },
    async move(id, { of }) {
      const from = await ownerOf(id);
      const to = of(pages.filter((page) => page !== from));
      if (!from) return false;
      await from.eval(`moveSessionTo(${js(id)}, ${windowIds.get(to)})`);
      return true;
    },
    async open(id, { of }) {
      const rest = SESSIONS.filter((one) => !run.opened.has(one.id));
      const next = rest[0]?.id;
      if (!next) return false;
      run.opened.add(next);
      await of(pages).eval(`openSession(sessionMap.get(${js(next)}))`, 15000);
      return true;
    },
    async hide(id, { of }) { const page = of(pages.filter((one) => !hidden.has(one))); if (!page) return false; await put(page, 'hide'); return true; },
    async show(id, { of }) { const page = of([...hidden]); if (!page) return false; await put(page, 'show'); return true; },
    async reload(id, { of }) {
      const page = of(pages);
      await page.eval('window.smokeOldPage = true');
      await page.send('Page.reload');
      await page.waitFor('the new page', 'typeof projectsLoadedOnce !== "undefined" && !window.smokeOldPage && projectsLoadedOnce && _getMyWindowId() != null && !!window.sessionAlerts', 15000);
      await openOlder(page);
      await page.eval(LISTEN);
      return true;
    },
  };
  const OFTEN = ['work', 'work', 'rest', 'ask', 'ask', 'answer', 'answer', 'clear', 'fail', 'stop', 'aside', 'back', 'rename', 'meter', 'meter', 'tasks', 'agent', 'move', 'open', 'open', 'hide', 'hide', 'show', 'show', 'show', 'reload'];

  /**
   * The mouse of this computer may stand where a window opens or comes back, and no
   * row moves while it is over the sidebar. Only then: a leave draws what waits.
   */
  async function pointerAway(page) {
    if (!await page.eval(`SidebarMotion.isHeld() || document.getElementById('sidebar').matches(':hover')`)) return;
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: await page.eval('innerWidth - 5'), y: 300 });
  }

  /** What the windows that can be seen show wrongly: [[window, sentence]]. */
  const wrongNow = async () => (await Promise.all(pages.map(async (page, i) => {
    if (hidden.has(page)) return [];
    await pointerAway(page);
    return (await page.eval(WRONG, 20000)).map((text) => `window ${i + 1}: ${text}`);
  }))).flat();

  /** Waits until all is right. Answers how long it took, or throws after `most`. */
  async function rightWithin(most, from = Date.now(), held = null) {
    for (;;) {
      const wrong = (await wrongNow()).filter((text) => !held?.test(text));
      const ms = Date.now() - from;
      if (!wrong.length) return ms;
      if (ms > most) throw new Error(`after ${Math.round(ms / 100) / 10} s: ${wrong.join('; ')}`);
      await sleep(100);
    }
  }

  await check('three windows start with sessions that run', async () => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), inspect: true, extraArgs: ['-r', path.join(__dirname, 'silent-watch.js'),
      // A page nobody has seen for five minutes gets its timers once a minute. Here it is so after five seconds.
      '--enable-features=IntensiveWakeUpThrottling:grace_period_seconds/5'] });
    main = await app.main();
    let [first] = await app.windows(1);
    pages = [first];
    await openOlder(first);
    for (let n = 2; n <= 3; n++) {
      await newWindow(first);
      pages = [...await app.windows(n)];
      await openOlder(pages.at(-1));
    }
    for (const page of pages) {
      windowIds.set(page, await page.waitFor('its number', 'window._getMyWindowId()'));
      await page.eval(LISTEN);
    }
    run.opened = new Set();
    for (const [i, page] of pages.entries()) {
      const { id } = SESSIONS[i];
      run.opened.add(id);
      await page.waitFor('the session', shown(row({ id })), 15000);
      await page.eval(`openSession(sessionMap.get(${js(id)}))`, 15000);
      await says(page, id, 'stand-in ready');
    }
    await rightWithin(5000 * PATIENCE);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a session that is used changes the lists of every window, and none reads all of them for it', async () => {
    const { id } = SESSIONS[1];
    for (const page of pages) await page.eval('Promise.resolve(loadProjects()).then(() => { window.smokeLists = cachedAllProjects; })');
    write(id, { type: 'user', message: { role: 'user', content: 'One more plank' } });
    const count = await waitFor('main to have read it', async () => {
      const n = await ask(`Promise.resolve(api.getProjectLists()).then((a) => JSON.parse(a).allProjects.flatMap((p) => p.sessions).find((s) => s.sessionId === ${js(id)}).messageCount)`);
      const had = await ask(`smokeLists.flatMap((p) => p.sessions).find((s) => s.sessionId === ${js(id)}).messageCount`);
      return (n > (run.hadMessages ??= had)) && n;
    });
    for (const page of pages) {
      await page.waitFor('the number of messages', `sessionMap.get(${js(id)}).messageCount === ${count}`, 5000);
      if (!await page.eval('smokeLists === cachedAllProjects')) throw new Error('the lists were read again');
      await page.waitFor('it on top', `cachedAllProjects[0].sessions[0].sessionId === ${js(id)}`, 1000);
    }
    await rightWithin(5000 * PATIENCE);
  });

  const seed = after('--seed', 7);
  const count = after('--steps', 40);
  await check(`a second after each of ${count} random steps (seed ${seed}) every window shows what main knows`, async () => {
    const random = randomFrom(seed);
    const told = [];
    const late = [];
    for (let n = 1; n <= count; n++) {
      const name = random.of(OFTEN);
      const ids = (await alive()).sort();
      const id = ids.length ? random.of(ids) : null;
      if (!id && !['open', 'hide', 'show', 'reload'].includes(name)) continue;
      const done = await steps[name](id, random);
      if (!done) continue;
      told.push(`${n} ${name} ${id?.slice(0, 4) || ''}`);
      await sleep(RIGHT_AFTER_MS);
      const wrong = (await wrongNow()).filter((text) => !HELD_BACK.test(text));
      if (!wrong.length) continue;
      const from = Date.now() - RIGHT_AFTER_MS;
      // How long it goes on says what repairs it. PATIENCE: on a busy computer it may be on its way.
      const ms = await rightWithin(70000, from, HELD_BACK).catch(() => Infinity);
      if (ms > RIGHT_AFTER_MS * PATIENCE + 700) late.push(`step ${told.at(-1)}: ${wrong.join('; ')} (right after ${ms === Infinity ? 'more than 70' : Math.round(ms / 100) / 10} s)`);
    }
    for (const page of [...hidden]) await put(page, 'show');
    await rightWithin(RIGHT_AFTER_MS * PATIENCE + 700, Date.now(), HELD_BACK).catch((err) => late.push(`all shown: ${err.message}`));
    // The context too, once the 15 s are over.
    await rightWithin(17000 * PATIENCE).catch((err) => late.push(`in the end: ${err.message}`));
    // xterm draws once more when a window comes back in which a terminal was closed while it was hidden, and finds no renderer.
    app.errors = app.errors.filter((text) => !/reading 'dimensions'.*xterm\.js/s.test(text));
    if (late.length) throw new Error(`${late.join(' || ')}. The steps: ${told.join(', ')}`);
  });

  await check('while every window has been hidden for long, a question is told of, a scheduled run, an answer and a next message arrive, and a session goes on after its limit', async () => {
    for (const page of [...hidden]) await put(page, 'show');
    const [asks, sends, goes] = SESSIONS.slice(-3).map(({ id }) => id);
    for (const [i, id] of [asks, sends, goes].entries()) {
      await startIn(pages[i], id);
      if (id === asks) continue;
      await type(id, 'box');
      await pages[i].waitFor('its input box', `PromptScreen.promptBox(handoffScreenRead(${js(id)})) === ''`);
    }
    await type(goes, 'limit');
    await pages[2].waitFor('it to have stopped', `!!sessionSignals.get(${js(goes)})?.limit`, 15000);
    const from = Date.now();
    await type(sends, 'busy');
    await pages[1].waitFor('it to work', `sessionSignals.get(${js(sends)})?.busy`);
    await ask(`api.nextMessages('add', ${js(sends)}, 'the next plank')`);
    const set = await ask(`api.planUseGoOn(${js(goes)}, true)`);
    if (set?.ok === false) throw new Error(set.why || set.error);
    for (const page of pages) await put(page, 'hide');
    await sleep(8000);
    // Else the pages here are only hidden, and not yet slowed down.
    const chain = await pages[0].eval('new Promise((done) => { let n = 0; const from = Date.now(); const step = () => (++n === 8 || Date.now() - from > 4000 ? done(n) : setTimeout(step, 10)); step(); setTimeout(() => done(n), 9000); })', 90000);
    if (chain === 8) throw new Error('the timers of a hidden page are not held back: this proves nothing');
    const took = {};
    const until = async (what, page, expression, ms) => {
      const start = Date.now();
      await page.waitFor(what, expression, ms);
      took[what] = `${(Date.now() - start) / 1000} s`;
    };
    const told = await pages[0].eval('smokeTold.length');
    await type(asks, 'permit');
    await until('the question to be told of', pages[0], `smokeTold.length > ${told}`, 1500);
    await pages[2].eval(ANSWER(asks), 20000);
    await until('the answer to arrive', pages[0], `${screenOf(asks)}.includes('answered: 1')`, 5000);
    // The clock of the schedules is main's. The run it starts goes through a window.
    const started = Date.now();
    await pages[1].eval('void runScheduleNow(cachedSchedules[0])');
    await waitFor('the scheduled run', () => programs(run).some(({ args }) => args.join(' ').includes('schedule-look.md')), 8000);
    took['a scheduled run'] = `${(Date.now() - started) / 1000} s`;
    await type(sends, 'idle');
    await until('the next message', pages[1], `${screenOf(sends)}.includes('heard: "the next plank"')`, 60000);
    await pages[2].waitFor('the message to go on', `${screenOf(goes)}.includes('heard: "continue')`, 90000);
    took['the message to go on'] = `${Math.round((Date.now() - from) / 1000)} s after its limit`;
    console.log(`     ${Object.entries(took).map(([what, ms]) => `${what}: ${ms}`).join(', ')}`);
    // Back in sight: the first picture is right already, nothing old flashes by.
    // Not the mark of a finished turn: it goes because the user looks at the session now.
    const rows = `[...document.querySelectorAll('#sidebar-content .session-item')].map((el) => [el.dataset.sessionId.slice(0, 4), el.querySelector('.session-state').title.replace('Finished, not read yet', 'Idle'), el.querySelector('.pill-text').textContent, el.classList.contains('has-running-pty')].join(' ')).sort()`;
    for (const page of pages) await page.eval(`document.addEventListener('visibilitychange', () => requestAnimationFrame(() => { window.smokeFirst = ${rows}; }), { once: true })`);
    for (const page of pages) await put(page, 'show');
    const back = await rightWithin(RIGHT_AFTER_MS * PATIENCE + 700);
    for (const page of pages) {
      const [first, now] = await page.eval(`[window.smokeFirst, ${rows}]`);
      // One that was started meanwhile gets its row a moment later: the lists are read when somebody sees them.
      const old = first.filter((one) => !now.includes(one));
      if (old.length) throw new Error(`the first picture had ${old.join('; ')}, then came ${now.join('; ')}`);
    }
    console.log(`     all three windows right ${back} ms after they came back, from their first picture on`);
  });

  await check('while no watch on a folder says anything, everything is right after a minute at the latest', async () => {
    for (const page of [...hidden]) await put(page, 'show');
    const [one, two] = SESSIONS.slice(-2).map(({ id }) => id);
    for (const [i, id] of [one, two].entries()) {
      await startIn(pages[i], id);
      await type(id, 'rest'); // its status file is there, and decides
      await ask(`api.renameSession(${js(id)}, null)`); // a random step may have named it: then the title is not shown
    }
    await sleep(1500);
    await inMain('globalThis.smokeSilent = true');
    try {
      steps.agent(one);
      const todos = Array.from({ length: 9 }, (_, i) => ({ content: `Plank ${i}`, status: 'pending', activeForm: '' }));
      write(one, { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_silent', name: 'TodoWrite', input: { todos } }] } },
        { type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'toolu_silent', content: 'ok' }] }, toolUseResult: { newTodos: todos } });
      write(two, { type: 'ai-title', aiTitle: 'Scrape the keel' });
      fs.writeFileSync(path.join(ctxDir, `${one}.json`), js({ session_id: one, ts: Date.now() / 1000, total_input_tokens: 543000, context_window_size: 1000000, used_percentage: 54 }));
      await type(two, 'ask');
      const from = Date.now();
      const wanted = {
        'the question': `sessionSignals.get(${js(two)})?.needsYou`,
        'its tasks': `sessionSignals.get(${js(one)})?.tasks?.total === 9`,
        'its agent': `sessionSignals.get(${js(one)})?.work?.list.some((task) => task.endMs === null)`,
        'its title': `document.querySelector(${js(`${row({ id: two })} .session-summary`)})?.textContent === 'Scrape the keel'`,
        'its context': `handoffRt.cache.get(${js(one)})?.sidecar?.total_input_tokens === 543000`,
      };
      const took = {};
      while (Object.keys(took).length < Object.keys(wanted).length && Date.now() - from < (SILENT_MOST_MS + 10000) * PATIENCE) {
        for (const [what, expression] of Object.entries(wanted)) {
          if (!took[what] && (await Promise.all(pages.map((page) => page.eval(expression)))).every(Boolean)) took[what] = `${Math.round((Date.now() - from) / 100) / 10} s`;
        }
        await sleep(250);
      }
      console.log(`     ${Object.entries(took).map(([what, ms]) => `${what} after ${ms}`).join(', ')}`);
      const never = Object.keys(wanted).filter((what) => !took[what]);
      if (never.length) throw new Error(`still old: ${never.join(', ')}`);
    } finally { await inMain('globalThis.smokeSilent = false'); }
  });

  await check('with the pointer over the sidebar a new row waits until it leaves, and a page that loads has its list', async () => {
    for (const page of [...hidden]) await put(page, 'show');
    const [under, other] = pages;
    await pointerAway(other);
    const order = `[...document.querySelectorAll('#sidebar-content .session-item')].map((el) => el.id).join()`;
    const place = await under.pointAt(row(SESSIONS[0]));
    const before = await under.eval(order);
    const id = 'e7777777-7777-4777-8777-777777777777';
    fs.writeFileSync(transcriptOf(id), makeTranscript({ sessionId: id, cwd: run.harbor, title: 'Caulk the seams', startMs: Date.now(), turns: 1 }));
    await other.waitFor('the new row where no pointer is', `!!document.getElementById('si-${id}')`, 10000 * PATIENCE);
    await sleep(1500);
    if (!await under.eval('SidebarMotion.isHeld()')) throw new Error('the pointer does not hold the list: this proves nothing');
    const after = await under.eval(order);
    if (after !== before) throw new Error(`the rows moved under the pointer, from ${before} to ${after}`);
    await pointerAway(under);
    await under.waitFor('the new row once the pointer has left', `!!document.getElementById('si-${id}')`, 1000 * PATIENCE);

    await under.eval('window.smokeOldPage = true');
    await under.send('Page.reload');
    // The pointer comes in as soon as there is a sidebar, before the lists are there.
    await waitFor('the list of a page that loads under the pointer', async () => {
      await under.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: place.x, y: place.y });
      return under.eval(`typeof projectsLoadedOnce !== 'undefined' && !window.smokeOldPage && projectsLoadedOnce && SidebarMotion.isHeld() && !!document.querySelector('#sidebar-content .project-group')`);
    }, 15000);
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 600000 };
