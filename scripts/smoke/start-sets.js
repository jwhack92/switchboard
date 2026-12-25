'use strict';

// A set of its own with `--all`: sets of sessions that start together (start-sets.js in the
// root), from the menu, over two windows, with a new session in one, and with the app.
// Alone: npm run smoke -- --start-sets

const fs = require('fs');
const path = require('path');
const { App, waitFor, sleep } = require('./app');
const { row, shown, choose, openOlder, newWindow, programs, running, programOf, says, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = {
  gate: { id: 'd1111111-1111-4111-8111-111111111111', project: 'harbor', title: 'Paint the gate' },
  crane: { id: 'd2222222-2222-4222-8222-222222222222', project: 'harbor', title: 'Oil the <b>crane</b>' },
  lamp: { id: 'd3333333-3333-4333-8333-333333333333', project: 'lighthouse', title: 'Light the lamp' },
  pier: { id: 'd4444444-4444-4444-8444-444444444444', project: 'pier', title: 'Mend the pier' },
};
const { gate, crane, lamp, pier } = SESSIONS;

function fill(run) {
  for (const session of Object.values(SESSIONS)) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[session.project]));
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${session.id}.jsonl`), makeTranscript({ sessionId: session.id, cwd: run[session.project], title: session.title, startMs: Date.now() - 3600000 }));
  }
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const begin = async (count) => {
    if (run.over) throw new Error('the run is over');
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(count);
    await openOlder(page);
  };
  const open = async (where, session) => {
    await where.click(`${row(session)} .session-summary`, `the row of "${session.title}"`);
    await says(where, session.id, 'stand-in ready');
  };
  const startsOf = ({ id }) => programs(run).filter((one) => one.sessionId === id).length;
  const runs = (...sessions) => waitFor(`${sessions.length} programs`, () => sessions.every(({ id }) => running(run).some((one) => one.sessionId === id)), 20000);
  const inWindow = (where, session) => where.waitFor(`"${session.title}" in this window`, `window._openSessions.has(${JSON.stringify(session.id)}) && !window._openSessions.get(${JSON.stringify(session.id)}).closed`, 20000);
  const menu = async (label) => {
    await page.click('#new-menu-btn', 'More to start');
    await page.waitFor('Start sets in the menu', `(() => { const item = [...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === 'Start sets'); item?._openSub(); return !!item; })()`);
    if (label) await choose(page, label);
  };
  const note = (text) => page.waitFor(`"${text}" in the status bar`, `document.getElementById('status-bar-note')?.textContent.includes(${JSON.stringify(text)})`, 30000);
  const stopAll = async (...sessions) => {
    for (const { id } of sessions) await page.eval(`window.api.stopSession(${JSON.stringify(id)})`);
    await waitFor('them to end', () => !running(run).some((one) => sessions.some(({ id }) => id === one.sessionId)), 15000);
  };
  const doing = (what, of = '') => `.start-sets ${of ? `[data-id="${of}"] ` : ''}[data-do="${what}"]`;
  const entries = () => page.eval(`StartSets.all()[0].entries.map((entry) => ({ id: entry.id, sessionId: entry.sessionId, kind: entry.kind, window: entry.window }))`);

  await check('the app starts for the sets of sessions', () => begin(1));
  if (results.at(-1).outcome !== 'PASS') return;

  let second;
  await check('the open sessions of two windows are saved as a set, from the menu beside the +', async () => {
    for (const session of [gate, crane, pier]) await open(page, session);
    await newWindow(page);
    second = (await app.windows(2)).find((one) => one !== page);
    await openOlder(second);
    await open(second, lamp);
    await page.eval('toggleGridView()');
    await menu('Save as a set');
    await page.waitFor('the box with the keyboard in the name', `document.activeElement.matches('.start-sets input[type="text"]')`);
    const words = await page.eval('document.querySelector(".start-sets-choices").textContent');
    if (words !== 'This window3 sessionsAll windows4 sessions in 2 windows') throw new Error(`it offers ${words}`);
    await page.send('Input.insertText', { text: 'Morning <i>round</i>' });
    await picture();
    await page.enter();
    await note('“Morning <i>round</i>” is saved');
    const kept = await entries();
    if (kept.length !== 4 || kept.filter((one) => one.window === 1).map((one) => one.sessionId).join() !== lamp.id) throw new Error(JSON.stringify(kept));
  });

  await check('a set that runs already is only shown', async () => {
    const before = programs(run).length;
    await menu();
    await page.waitFor('the set with its size', `[...document.querySelectorAll('.ctx-submenu .ctx-item')].some((el) => el.textContent.includes('Morning <i>round</i>') && el.textContent.includes('4 sessions'))`);
    await picture();
    await choose(page, 'Morning <i>');
    await note('is open: 4 sessions');
    if (programs(run).length !== before) throw new Error('something was started');
  });

  await check('a set brings its sessions back in their windows, one after the other, and names a folder that is gone', async () => {
    await stopAll(gate, crane, lamp, pier);
    await app.closeWindow(second);
    await page.eval('sessionStorage.clear(); addEventListener("pagehide", () => sessionStorage.clear()); window.smokeOldPage = true');
    await page.send('Page.reload'); // nothing on screen, as in the morning
    await page.waitFor('the new page', '!window.smokeOldPage && typeof openSessions !== "undefined" && document.readyState === "complete" && window._getMyWindowId() != null && StartSets.all().length === 1', 15000);
    await openOlder(page);
    fs.rmSync(run.pier, { recursive: true });
    const before = [gate, crane, lamp].map(startsOf);
    await page.eval(`window.smokeLines = new Set(); new MutationObserver(() => { const el = document.querySelector('.start-set-line-text'); if (el) window.smokeLines.add(el.textContent); }).observe(document.getElementById('status-bar'), { childList: true, subtree: true, characterData: true }); 0`);
    await menu('Morning <i>');
    second = (await app.windows(2)).find((one) => one !== page);
    await runs(gate, crane, lamp);
    for (const [where, session] of [[page, gate], [page, crane], [second, lamp]]) await inWindow(where, session);
    await note('3 of 4 are open. Mend the pier: This folder no longer exists');
    await page.waitFor('the grid with both', `gridViewActive && document.querySelectorAll('.grid-card').length === 2`);
    await second.waitFor('its session on screen', `activeSessionId === ${JSON.stringify(lamp.id)}`);
    const lines = await page.eval('[...window.smokeLines].join("|")');
    if (!lines.includes('Starting “Morning <i>round</i>”: 1 of 4|') || !lines.includes('4 of 4')) throw new Error(`the line said ${lines}`);
    // The record of the last one was once not there yet.
    await waitFor('the record of each start', () => [gate, crane, lamp].every((one, i) => startsOf(one) > before[i]), 10000).catch(() => {});
    const after = [gate, crane, lamp].map(startsOf);
    if (after.some((n, i) => n !== before[i] + 1)) throw new Error(`started ${before} and then ${after} times`);
    if (!(await programOf(run, lamp.id)).args.includes('--resume')) throw new Error('it was not resumed');
    await page.click('#status-bar-note button', 'Show why');
    await page.waitFor('the reason', `document.querySelector('.app-dialog-message')?.textContent.startsWith('Mend the pier\\nThis folder no longer exists')`);
    await picture();
    await sleep(700); // a key sooner than this is taken for a slip (dialogs.js)
    await page.enter();
  });

  await check('a set is edited by keyboard: taken out, undone, moved, renamed, and a new session with a saved prompt', async () => {
    await page.eval(`window.api.savedPrompts('save', { name: 'Tide', text: 'when is high tide in {project}', projectPath: null }).then(() => window.api.savedPrompts('save', { name: 'Ask', text: '{?What}', projectPath: null }))`);
    await menu('Edit sets');
    await page.waitFor('the box', `document.activeElement.matches(${JSON.stringify(doing('start'))})`);
    await picture();
    await page.tabTo(doing('edit'));
    await page.enter();
    const [first] = await entries();
    await page.waitFor('the sessions and the folder that is gone', `document.activeElement.dataset.do === 'name' && document.querySelectorAll('.start-sets-row').length === 4 && !!document.querySelector('.start-sets-wrong')`);
    await page.eval(`document.querySelector(${JSON.stringify(doing('out', first.id))}).focus()`);
    await page.enter();
    await page.waitFor('Undo with the keyboard', `StartSets.all()[0].entries.length === 3 && document.activeElement.textContent === 'Undo'`);
    await page.enter();
    await page.waitFor('it to be back in its place', `StartSets.all()[0].entries[0]?.id === ${JSON.stringify(first.id)}`);
    await page.eval(`document.querySelector(${JSON.stringify(doing('down', first.id))}).focus()`);
    await page.enter();
    await page.waitFor('it one place down, with the keyboard still on its button', `StartSets.all()[0].entries[1].id === ${JSON.stringify(first.id)} && document.activeElement.closest('[data-id]')?.dataset.id === ${JSON.stringify(first.id)} && document.activeElement.dataset.do === 'down'`);
    await page.click(doing('add-new'), 'Add a new session');
    await page.eval(`document.querySelector(${JSON.stringify(doing('folder'))}).value = ${JSON.stringify(run.lighthouse)}`);
    await page.click(doing('add-folder'), 'Add');
    await page.waitFor('it in the set, with the keyboard on its first message', `StartSets.all()[0].entries.length === 5 && document.activeElement.dataset.do === 'prompt'`);
    const options = await page.eval('[...document.activeElement.options].map((one) => one.textContent + (one.disabled ? " off" : "")).join()');
    if (options !== 'No first message,Tide,Ask (has to be filled in) off') throw new Error(`the prompts are ${options}`);
    await page.eval(`(() => { const el = document.activeElement; el.selectedIndex = 1; el.dispatchEvent(new Event('change', { bubbles: true })); })()`);
    await page.waitFor('the prompt to be kept', `!!StartSets.all()[0].entries.find((entry) => entry.kind === 'new')?.promptId`);
    await page.fill(doing('name'), 'Early', 'the name');
    await page.enter();
    await page.waitFor('the new name', `StartSets.all()[0].name === 'Early'`);
    const unnamed = await page.eval(`[...document.querySelectorAll('.start-sets :is(input, select, button)')].filter((el) => !el.labels?.[0]?.textContent.trim() && !el.getAttribute('aria-label') && !el.textContent.trim()).length`);
    if (unnamed) throw new Error(`${unnamed} controls have no name`);
    await picture();
    // The pier is still gone, and all else runs: only the new one starts.
    const before = programs(run).length;
    await page.click(doing('start'), 'Start');
    await note('“Early”: 4 of 5 are open');
    const made = await waitFor('the new session', () => running(run).find((one) => one.args.includes('when is high tide in lighthouse')));
    if (!made.args.includes('--session-id') || programs(run).length !== before + 1) throw new Error(`started: ${made.args.join(' ')}`);
  });

  await check('at 800 pixels the boxes fit, and everything in them can be reached', async () => {
    await page.send('Emulation.setDeviceMetricsOverride', { width: 800, height: 500, deviceScaleFactor: 1, mobile: false });
    try {
      await page.eval('StartSets.open(StartSets.all()[0].id)');
      await page.waitFor('the box', `document.querySelectorAll('.start-sets-row').length === 5`);
      await picture();
      const out = await page.eval(`(() => {
        const box = document.querySelector('.start-sets').getBoundingClientRect();
        const wrong = [...document.querySelectorAll('.start-sets :is(button, input, select)')].filter((el) => { const b = el.getBoundingClientRect(); return b.left < box.left || b.right > box.right || (!el.closest('.start-sets-rows') && (b.top < 0 || b.bottom > innerHeight)); });
        return box.top < 0 || box.bottom > innerHeight ? 'the box is cut' : wrong.map((el) => el.textContent || el.dataset.do).join();
      })()`);
      if (out) throw new Error(`outside: ${out}`);
      await page.escape();
      await page.waitFor('the list', `document.querySelector('.start-sets h3').textContent === 'Start sets'`);
      await page.escape();
      await page.waitFor('it to close', '!document.querySelector(".start-sets")');
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });

  await check('a set is found in the quick switcher, and Stop leaves the rest', async () => {
    await stopAll(gate, crane, lamp);
    const before = [gate, crane, lamp].reduce((sum, one) => sum + startsOf(one), 0);
    await page.key('P', { code: 'KeyP', keyCode: 80, modifiers: 10 });
    await page.waitFor('the quick switcher', shown('.quick-switch'));
    await page.typeLine('set early');
    await page.waitFor('the line with Stop', '!!document.querySelector(".start-set-line button")');
    await page.click('.start-set-line button', 'Stop');
    await note('was stopped');
    await picture();
    await sleep(1500);
    const n = [gate, crane, lamp].reduce((sum, one) => sum + startsOf(one), 0) - before;
    if (n > 1) throw new Error(`${n} were started`);
  });

  await check('a set starts with the app, once it is chosen in the settings', async () => {
    await page.eval(`openSettingsViewer('global')`);
    await page.waitFor('the setting', `document.querySelectorAll('#sv-start-set option').length === 2`);
    const chosen = await page.eval(`document.getElementById('sv-start-set').value`);
    if (chosen) throw new Error('it is on at first');
    await page.eval(`SettingsFind.reveal('sv-start-set'); 0`);
    await page.eval(`(() => { const el = document.getElementById('sv-start-set'); el.selectedIndex = 1; el.dispatchEvent(new Event('change', { bubbles: true })); el.scrollIntoView({ block: 'center' }); })()`);
    await picture();
    await page.click('#settings-close', 'Close');
    await waitFor('it to be kept', () => page.eval(`window.api.getSetting('global').then((all) => !!all.startSetOnStartup)`));
    // All of them open or not, the next start has them: here none is on the list of the last run.
    await page.eval(`window.api.getSetting('global').then((all) => window.api.setSetting('global', { ...all, restoreOnStartup: 'off' }))`);
    for (const window of [...app.pages].reverse()) await app.closeWindow(window);
    await waitFor('the app to end', () => app.exit, 15000);
    await waitFor('the programs to end', () => !running(run).length, 20000);
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page, second] = await app.windows(2);
    await runs(gate, crane, lamp);
    const windows = await Promise.all([page, second].map((one) => one.waitFor('its sessions', `window._openSessions?.size && [...window._openSessions.keys()].join()`, 20000)));
    if (!windows.some((ids) => ids.includes(lamp.id) && !ids.includes(gate.id))) throw new Error(`the windows have ${windows.join(' and ')}`);
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' }, fill, runChecks, totalMs: 150000 };
