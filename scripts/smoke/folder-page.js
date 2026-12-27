'use strict';

// A set of its own with `--all`: the page of a folder (public/folder-page.js), with real sessions, clicks and keys.
// Nobody made a project by hand, so there is no tab for them; every folder has its page. What stands on it, the text
// a model wrote (the stand-in answers it) and the last words without it, a search, the files, a new session from its
// field, and the way back, which leaves the session on screen and the list where they were.
// Alone: npm run smoke -- --folder-page

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { says, choose, shown, hasKeyboard, openOlder, createChecks } = require('./checks');
const { programs } = require('./run-folder');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const HOUR = 3600 * 1000;
const at = (n, title, where, hoursAgo) => ({ id: `af${n + 10}1111-1111-4111-8111-111111111111`, title, where, hoursAgo });
const GATE = at(0, 'Paint the gate', 'harbor', 1);
const HARBOR = [GATE, ...Array.from({ length: 11 }, (_, i) => at(i + 1, `Boat number ${i + 1}`, 'harbor', i + 2))];
const LAMP = at(20, 'Oil the lamp', 'lighthouse', 26);
const LONG_AGO = at(21, 'Count the crates', 'pier', 60 * 24);
const q = JSON.stringify;
const PAGE = '#folder-viewer';
const ROWS = `[...document.querySelectorAll('${PAGE} .folder-session')].map((el) => el.dataset.sessionId)`;

function fill(run) {
  for (const { id, title, where, hoursAgo } of [...HARBOR, LAMP, LONG_AGO]) {
    const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run[where]));
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.jsonl`);
    const startMs = Date.now() - hoursAgo * HOUR;
    fs.writeFileSync(file, makeTranscript({ sessionId: id, cwd: run[where], title, startMs }));
    fs.utimesSync(file, new Date(startMs + 60000), new Date(startMs + 60000));
  }
  fs.writeFileSync(path.join(run.harbor, 'gate.md'), '# Gate\n\nIt is red.\n');
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log'), activeOnTop: true });
  let page = null;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (q(is) !== q(should)) throw new Error(`${what}: ${q(is)}, not ${q(should)}`); };
  const open = () => page.waitFor('the page', `${shown(PAGE)} && FolderPage.folderNow() === ${q(run.harbor)} && document.activeElement.matches('${PAGE} textarea')`);
  const closed = () => page.waitFor('it to close', `!(${shown(PAGE)})`);
  const setTexts = (isOn) => page.eval(`window.api.mergeSetting('global', { cardTexts: ${isOn} }).then(() => 1)`);
  const press = async (label) => {
    await page.waitFor(`"${label}"`, `(() => {
      document.querySelectorAll('[data-smoke-page]').forEach((el) => el.removeAttribute('data-smoke-page'));
      const el = [...document.querySelectorAll('${PAGE} button')].find((one) => one.checkVisibility() && one.textContent.startsWith(${q(label)}));
      el?.setAttribute('data-smoke-page', '');
      return !!el;
    })()`);
    await page.click('[data-smoke-page]', label);
  };
  /** Marks the header of the folder, and answers how to find it or a part of it. */
  const header = async (part = '') => {
    await page.waitFor('the folder in the list', `(() => {
      const id = sessionMap.get(${q(GATE.id)})?.projectPath;
      const el = [...document.querySelectorAll('.project-header')].find((one) => one.textContent.includes('harbor'));
      el?.setAttribute('data-smoke-head', '');
      return !!id && !!el;
    })()`);
    return `[data-smoke-head]${part}`;
  };

  await check('without a project that was made by hand there is no tab for them, and a folder has a page', async () => {
    [page] = await app.windows(1);
    await page.waitFor('the line of all sessions', `!!document.querySelector('.others-head')`, 20000);
    same('the tab Projects', await page.eval(shown('.sidebar-tab[data-tab="projects"]')), false);
    await setTexts(false);
    await page.eval(`openSession(sessionMap.get(${q(GATE.id)})).then(() => 1)`, 20000);
    await says(page, GATE.id, 'stand-in ready', 20000);
    await page.click('.list-switch button:last-child', 'All');
    const place = `document.querySelector('[data-smoke-head]').getBoundingClientRect().top`;
    await header();
    const before = await page.eval(place);
    await page.click(await header(' .project-page-btn'), 'Open project page');
    await open();
    await header();
    same('the folder in the list', await page.eval(place), before);
    same('the active session', await page.eval('activeSessionId'), GATE.id);
    await page.waitFor('the running one first, then eight', `${ROWS}.length === 9 && ${ROWS}[0] === ${q(GATE.id)}`);
    await page.waitFor('what was said last', `document.querySelector('${PAGE} .folder-lines').textContent.includes('Answer 2.')`, 20000);
    await picture();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('Escape leads back to the terminal; the menu of the folder and the card lead to the page too', async () => {
    await page.escape();
    await closed();
    await hasKeyboard(page, GATE.id);
    await page.click(await header(' .project-more-btn'), 'the menu of the folder');
    await page.waitFor('its first entry', `document.querySelector('.ctx-menu .ctx-item .ctx-label')?.textContent === 'Open project page'`);
    await choose(page, 'Open project page');
    await open();
    await press('Close');
    await closed();
    await page.click('.list-switch button:first-child', 'Active');
    await page.click(`#active-top #si-${GATE.id} .card-project`, 'the project on the card');
    await open();
    await page.click(`#active-top #si-${GATE.id} .card-project`, 'the project on the card, again');
    await closed();
  });

  await check('a model writes where it stands, once the descriptions are on', async () => {
    await setTexts(true);
    await page.click(`#active-top #si-${GATE.id} .card-project`, 'the project on the card');
    await open();
    await page.waitFor('the text', `document.querySelector('${PAGE} .folder-lines').textContent.includes('The stand-in has painted the gate.')`, 60000);
    same('its parts', await page.eval(`[...document.querySelectorAll('${PAGE} .folder-lines .folder-label')].map((el) => el.textContent)`), ['Done', 'Next']);
    await page.waitFor('from when it is', `/^Written /.test(document.querySelector('${PAGE} .folder-note').textContent)`);
    await picture();
    await setTexts(false);
  });

  await check('a search looks among the sessions of the folder, "Show more" shows the rest, and nothing is cut in a narrow window', async () => {
    await press('Show more');
    await page.waitFor('all twelve', `${ROWS}.length === 12`);
    await page.fill(`${PAGE} .folder-search`, 'boat number 7', 'the search');
    await page.waitFor('the one', `${q([HARBOR[7].id])} === JSON.stringify(${ROWS})`, 20000);
    await page.fill(`${PAGE} .folder-search`, 'oil the lamp', 'the search');
    await page.waitFor('none of another folder', `document.querySelector('${PAGE} .folder-search ~ .folder-note').textContent === 'None found'`, 20000);
    await page.escape();
    await page.waitFor('all again, on the page', `${ROWS}.length === 12 && ${shown(PAGE)}`);
    try {
      await page.send('Emulation.setDeviceMetricsOverride', { width: 760, height: 700, deviceScaleFactor: 1, mobile: false });
      await sleep(300);
      same('out of the page', await page.eval(`(() => { const right = document.querySelector('${PAGE}').getBoundingClientRect().right; return [...document.querySelectorAll('${PAGE} *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > right + 1).map((el) => el.className); })()`), []);
      await picture();
    } finally { await page.send('Emulation.clearDeviceMetricsOverride'); }
  });

  await check('the files open beside the page and close with it', async () => {
    await press('Files');
    await page.waitFor('the files', `${shown(`${PAGE} #file-panel`)} && document.querySelector('${PAGE} #file-panel').textContent.includes('gate.md')`, 10000);
    await picture();
    await press('Close');
    await closed();
    same('the place of the files', await page.eval(`document.getElementById('file-panel').parentElement.id`), 'terminal-split');
  });

  await check('what is typed into the field starts a session in that folder', async () => {
    await page.click(`#active-top #si-${GATE.id} .card-project`, 'the project on the card');
    await open();
    await page.send('Input.insertText', { text: 'Sweep the deck' });
    await page.enter();
    await closed();
    for (let i = 0; !programs(run).some(({ args, cwd }) => args.at(-1) === 'Sweep the deck' && path.basename(cwd) === path.basename(run.harbor)); i++) {
      if (i > 200) throw new Error('no session was started with the text');
      await sleep(100);
    }
    await page.waitFor('two running sessions', `[...openSessions.values()].filter((one) => !one.closed).length === 2`, 10000);
  });

  await check('a folder that was used long ago is behind Older, one of last week is not', async () => {
    await page.click('.list-switch button:last-child', 'All');
    const heads = `[...document.querySelectorAll('.project-header')].map((el) => el.textContent)`;
    await page.waitFor('the folder of yesterday', `${heads}.some((text) => text.includes('lighthouse'))`);
    same('the old one in the list', await page.eval(`${heads}.some((text) => text.includes('pier'))`), false);
    await openOlder(page);
    await page.waitFor('it, behind Older', `document.getElementById('sidebar-content').textContent.includes('pier')`);
    await picture();
  });
}

module.exports = { projects: { harbor: 'harbor', lighthouse: 'lighthouse', pier: 'pier' }, fill, runChecks, totalMs: 180000 };
