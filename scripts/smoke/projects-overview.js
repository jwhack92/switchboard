'use strict';

// A set of its own with `--all`: the overview of all projects (public/projects-overview.js), with real sessions, clicks and
// keys. The tab opens it beside the sessions; a row leads to the page of its project and Escape back to that row; + starts
// a session without a question; a project that was made by hand is a row too and leads to the page and the list it has.
// Alone: npm run smoke -- --projects-overview

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { says, choose, shown, hasKeyboard, createChecks } = require('./checks');
const { programs } = require('./run-folder');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const HOUR = 3600 * 1000;
const at = (n, title, where, hoursAgo) => ({ id: `ae${n + 10}1111-1111-4111-8111-111111111111`, title, where, hoursAgo });
const GATE = at(0, 'Paint the gate', 'harbor', 5);
const LAMP = at(1, 'Oil the lamp', 'lighthouse', 2);
const CRATES = at(2, 'Count the crates', 'pier', 24 * 60);
const q = JSON.stringify;
/** The name of the project in the header over its card. */
const PROJECT_OVER_IT = `#active-top .card-group:has(#si-${GATE.id}) > .top-head .card-project`;
const PAGE = '#overview-viewer';
const TAB = '.sidebar-tab[data-tab="projects"]';
const NAMES = `[...document.querySelectorAll('${PAGE} .overview-row')].filter((el) => el.checkVisibility()).map((el) => el.querySelector('.overview-name').textContent)`;

function fill(run) {
  for (const { id, title, where, hoursAgo } of [GATE, LAMP, CRATES]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[where]));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jsonl`);
    const startMs = Date.now() - hoursAgo * HOUR;
    fs.writeFileSync(file, makeTranscript({ sessionId: id, cwd: run[where], title, startMs }));
    fs.utimesSync(file, new Date(startMs + 60000), new Date(startMs + 60000));
  }
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), activeOnTop: true });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (q(is) !== q(should)) throw new Error(`${what}: ${q(is)}, not ${q(should)}`); };
  const isOpen = () => page.waitFor('the overview', shown(PAGE));
  const isClosed = () => page.waitFor('it to close', `!(${shown(PAGE)})`);
  const setTexts = (isOn) => page.eval(`window.api.mergeSetting('global', { cardTexts: ${isOn} }).then(() => 1)`);
  /** Marks the row of a project, and answers how to find a part of it. */
  const row = async (name, part = '') => {
    await page.waitFor(`the row of ${name}`, `(() => {
      document.querySelectorAll('[data-smoke-row]').forEach((el) => el.removeAttribute('data-smoke-row'));
      const el = [...document.querySelectorAll('${PAGE} .overview-row')].find((one) => one.checkVisibility() && one.querySelector('.overview-name').textContent === ${q(name)});
      el?.setAttribute('data-smoke-row', '');
      return !!el;
    })()`);
    return `[data-smoke-row] ${part}`;
  };
  const lit = () => page.eval(`[...document.querySelectorAll('.sidebar-tab.active')].map((el) => el.dataset.tab).join()`);

  await check('the tab Projects opens all projects beside the sessions, what runs first, and old ones behind a fold', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the line of all sessions', `!!document.querySelector('.others-head')`, 20000);
    await setTexts(false);
    await page.eval(`openSession(sessionMap.get(${q(GATE.id)})).then(() => 1)`, 20000);
    await says(page, GATE.id, 'stand-in ready', 20000);
    await page.waitFor('its card', shown(`#active-top #si-${GATE.id}`)); // with the pointer over the sidebar it would not come
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    await page.waitFor('the two of the last days', `${NAMES}.sort().join() === ${q(['harbor', 'lighthouse'].map((name) => path.basename(run[name])).sort().join())}`);
    same('the lit tab', await lit(), 'projects');
    await page.waitFor('the sessions beside it', `activeTab === 'sessions' && ${shown(`#si-${GATE.id}`)}`);
    same('the title', await page.eval(`document.title.startsWith('Projects')`), true);
    await page.waitFor('the running session by its name', `document.querySelector('${PAGE} .overview-live .overview-session')?.textContent === ${q(GATE.title)}`);
    // Its row is made anew when the answer is read, so it is looked for each time.
    await page.waitFor('what was said last', `[...document.querySelectorAll('${PAGE} .overview-row')].find((el) => el.querySelector('.overview-name').textContent === ${q(path.basename(run.lighthouse))})?.textContent.includes('Answer 2.')`, 20000);
    await picture();
    await page.click(`${PAGE} .overview-fold`, 'Older');
    await page.waitFor('the old one', `${NAMES}.includes(${q(path.basename(run.pier))})`);
    await page.click(`${PAGE} .overview-fold`, 'Older, again');
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a row leads to the page of its project, and Escape to that row and then to the terminal', async () => {
    const name = path.basename(run.lighthouse);
    await page.click(await row(name, '.overview-name'), 'the name of the project');
    await page.waitFor('its page', `${shown('#folder-viewer')} && FolderPage.folderNow() === ${q(run.lighthouse)}`);
    same('the lit tab', await lit(), 'projects');
    await page.escape();
    await isOpen();
    await page.waitFor('the keyboard at the row', `document.activeElement.closest('.overview-row')?.querySelector('.overview-name').textContent === ${q(name)}`);
    await page.escape();
    await isClosed();
    await hasKeyboard(page, GATE.id);
    same('the lit tab', await lit(), 'sessions');
    // From its page the tab leads to all of them, and the tab of the sessions to the terminal.
    await page.click(PROJECT_OVER_IT, 'the project over the card');
    await page.waitFor('the page', shown('#folder-viewer'));
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    await page.click('.sidebar-tab[data-tab="sessions"]', 'the tab Sessions');
    await isClosed();
    await hasKeyboard(page, GATE.id);
  });

  await check('the settings over it give it back', async () => {
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    await page.click('#global-settings-btn', 'the settings');
    await page.waitFor('them', `${shown('#settings-viewer')} && !(${shown(PAGE)})`);
    await page.click('#settings-close', 'Close');
    await isOpen();
    await page.waitFor('the keyboard on it', `document.querySelector('${PAGE}').contains(document.activeElement)`);
    same('the lit tab', await lit(), 'projects');
  });

  await check('another icon puts it away: the notes stand beside the session again', async () => {
    await page.click('.sidebar-tab[data-tab="memory"]', 'the tab Notes');
    await isClosed();
    await page.waitFor('the session', shown('#terminal-area'));
    same('the lit tab', await lit(), 'memory');
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    same('the lit tab', await lit(), 'projects');
  });

  await check('a model writes where a project stands for who stays, and its line changes by itself', async () => {
    await setTexts(true);
    await page.waitFor('the text', `document.querySelector('${PAGE}').textContent.includes('The boats come after it.')`, 60000);
    await picture();
    await setTexts(false);
  });

  await check('+ starts a session in that folder without a question', async () => {
    await page.click(await row(path.basename(run.lighthouse), '.overview-start'), 'New session');
    await isClosed();
    for (let i = 0; !programs(run).some(({ cwd }) => path.basename(cwd) === path.basename(run.lighthouse)); i++) {
      if (i > 200) throw new Error('no session was started there');
      await sleep(100);
    }
    same('a dialog', await page.eval(`!!document.querySelector('.new-session-overlay')`), false);
    await page.waitFor('its terminal', `${shown('#terminal-area')} && openSessions.get(activeSessionId)?.session.projectPath === ${q(run.lighthouse)}`, 10000);
  });

  await check('a project made by hand is a row, and leads to its page with the list of them on the left', async () => {
    const made = await page.eval(`window.api.createProject({ name: 'Smoke boats', folders: [{ path: ${q(run.pier)}, mode: 'in-place' }] }).then((one) => loadProjects().then(() => one))`, 20000);
    if (made.error) throw new Error(made.error);
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    await page.click('.overview-menu', 'the menu of the page');
    await choose(page, 'New project');
    await page.waitFor('the dialog', shown('#np-add-folder'));
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('#np-add-folder')`);
    if (!await page.eval(`${NAMES}.includes('Smoke boats')`)) await page.click(`${PAGE} .overview-fold`, 'Older');
    same('one without a session', await page.eval(`document.querySelector(${q(await row('Smoke boats'))}).textContent.includes('not used yet')`), true);
    await page.click(await row('Smoke boats', '.overview-name'), 'the project');
    await page.waitFor('its page and its list', `${shown('#project-viewer')} && ${shown('#projects-content .proj-row')} && selectedProject()?.name === 'Smoke boats'`);
    same('the lit tab', await lit(), 'projects');
    await picture();
    await page.click(TAB, 'the tab Projects');
    await isOpen();
    await page.waitFor('the sessions on the left again', `${shown('#sidebar-content')} && !(${shown('#projects-content')}) && !(${shown('#project-viewer')})`);
  });

  await check('nothing is cut or out of the page in a narrow window', async () => {
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      same('out of the page', await page.eval(`(() => { const right = document.querySelector('${PAGE}').getBoundingClientRect().right; return [...document.querySelectorAll('${PAGE} *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > right + 1).map((el) => el.className); })()`), []);
      await picture();
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' }, fill, runChecks, totalMs: 180000 };
