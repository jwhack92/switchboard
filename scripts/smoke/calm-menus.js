'use strict';

// A set of its own with `--all`: every menu has one order and fits into a small window, what ends or
// deletes something never comes up to where another entry was just clicked, and a menu that is open has
// the keyboard and stays as it is. All with real clicks and keys. Alone: npm run smoke -- --calm-menus

const fs = require('fs');
const path = require('path');
const { App, sleep } = require('./app');
const { row, shown, openOlder, says, screenOf, hasKeyboard, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const [boat, wall] = ['Paint the boat', 'Mend the wall'].map((title, i) => ({ id: `cf${i + 1}11111-1111-4111-8111-111111111111`, title }));
// The smallest window there is, and 1920 by 1080, both at 100 and 200 percent.
const SIZES = [[1920, 1080, 1], [800, 500, 1], [800, 500, 2], [960, 540, 2]];
const ENDS = /^(Stop|Stop all sessions…|Stop all…|Delete for good…|Delete track|Delete track and archive its sessions|Remove project…|Remove worktree…)$/;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  for (const { id, title } of [boat, wall]) fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - 3600000 }));
}

async function runChecks(run, out, results) {
  const app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
  let page = null;
  const js = JSON.stringify;
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const same = (what, is, should) => { if (js(is) !== js(should)) throw new Error(`${what}: ${js(is)}, not ${js(should)}`); };
  const size = ([width, height, deviceScaleFactor]) => page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
  const mouse = (type, { x, y }, more = {}) => page.send('Input.dispatchMouseEvent', { type, x, y, ...more });
  const press = async (at, button = 'left') => { await mouse('mouseMoved', at); await mouse('mousePressed', at, { button, clickCount: 1 }); await mouse('mouseReleased', at, { button, clickCount: 1 }); };
  const noMenu = () => page.waitFor('the menu to close', '!document.querySelector(".ctx-menu")');
  const itemOf = (label) => `[...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === ${js(label)})`;

  /** The menu that is open: [{ label, top, bottom, gray, title }], with '-' for a line. */
  const read = () => page.waitFor('the menu', `(() => {
    const menu = document.querySelector('.ctx-menu');
    return menu && [...menu.children].map((el) => { const box = el.getBoundingClientRect(); return { label: el.querySelector('.ctx-label')?.textContent || '-', top: box.top, bottom: box.bottom, gray: el.classList.contains('disabled'), title: el.title }; });
  })()`);
  const labels = (menu) => menu.map(({ label }) => label);
  /** A right-click there, always at the same point of it, so that two menus of one thing can be compared. */
  const menuOf = async (selector) => {
    await page.waitFor(selector, shown(selector), 15000);
    const at = await page.eval(`(() => { const box = document.querySelector(${js(selector)}).getBoundingClientRect(); return { x: box.left + 30, y: box.top + 8 }; })()`);
    await press(at, 'right');
    return read();
  };
  const clickOn = async (label) => {
    await page.waitFor(`"${label}" in the menu`, `!!(${itemOf(label)})`);
    const at = await page.eval(`(() => { const box = (${itemOf(label)}).getBoundingClientRect(); return { x: box.left + 20, y: box.top + box.height / 2 }; })()`);
    await press(at);
    return at;
  };
  /** Nothing in the menu that ends something may stand where the pointer has just clicked. */
  const noEndUnder = (what, menu, { y }) => {
    const under = menu.find(({ top, bottom }) => y >= top && y <= bottom);
    if (under && ENDS.test(under.label) && !under.gray) throw new Error(`after "${what}" the pointer is on "${under.label}"`);
  };

  await check('the menu of a session has its order, and Stop is where nothing was while it did not run', async () => {
    [page] = await app.windows(1);
    await openOlder(page);
    await size(SIZES[3]);
    // One that runs keeps the folder open and the rows where they are.
    await page.click(`${row(wall)} .session-summary`, wall.title);
    await says(page, wall.id, 'stand-in ready');
    const ended = await menuOf(row(boat));
    same('one that has ended', labels(ended), ['Resume with options…', 'Rename…', 'Pin', 'Mark as unread', 'Set aside…', '-', 'Message history', 'Changed files', 'Details', 'More', '-', 'Archive']);
    if (!ended[4].gray || !ended[4].title) throw new Error('"Set aside…" is not gray with its reason, where there is nothing to set aside');
    await page.escape();
    await noMenu();
    await page.click(`${row(boat)} .session-summary`, boat.title);
    await says(page, boat.id, 'stand-in ready');
    const runs = await menuOf(row(boat));
    same('one that runs', labels(runs), ['Move to window…', ...labels(ended).slice(1), 'Stop']);
    const height = (menu) => menu.map(({ top, bottom }) => Math.round(bottom - top)).join();
    same('the places down to Archive', height(runs.slice(0, -1)), height(ended));
    await picture();
    await page.escape();
    await noMenu();
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('a menu that is open has the keyboard: letters, arrows and Escape, and the terminal hears nothing and gets it back', async () => {
    await page.eval(`openSessions.get(${js(boat.id)}).terminal.focus()`);
    await hasKeyboard(page, boat.id);
    const before = await page.eval(screenOf(boat.id));
    await menuOf(row(boat));
    const at = (label) => page.waitFor(`the keyboard on "${label}"`, `document.activeElement.matches('.ctx-item') && document.activeElement.querySelector('.ctx-label').textContent === ${js(label)}`);
    const letter = (key) => page.key(key, { code: `Key${key.toUpperCase()}`, keyCode: key.toUpperCase().charCodeAt(0) });
    await letter('p');
    await at('Pin');
    await sleep(900); // a new word
    for (const key of 'mor') await letter(key);
    await at('More');
    await page.key('ArrowRight', { keyCode: 39 });
    await at('Model and effort…');
    await page.key('ArrowLeft', { keyCode: 37 });
    await at('More');
    // It stays as it is while the session needs the user, and while main says more of it.
    const html = `document.querySelector('.ctx-menu').innerHTML`;
    const was = await page.eval(html);
    await page.eval(`applySessionSignal(${js(boat.id)}, { live: true, needsYou: true, priorIds: [] }); refreshSidebar()`);
    await sleep(400);
    if (await page.eval(html) !== was) throw new Error('the menu changed while it was open');
    await at('More');
    await page.eval(`applySessionSignal(${js(boat.id)}, null)`);
    await page.escape();
    await noMenu();
    await hasKeyboard(page, boat.id, 'after the menu');
    same('what the terminal shows', await page.eval(screenOf(boat.id)), before);
  });

  let project = null;
  await check('after each click in the menu of a project, a track and a session, nothing that ends it is under the pointer', async () => {
    project = await page.eval(`window.api.createProject(${js({ name: 'Harbor', folders: [{ path: run.harbor, mode: 'in-place' }] })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    await page.eval(`window.api.createTrack(${js(project)}, { name: 'Hull' }).then(() => loadProjects())`);
    const now = `cachedProjectTreeAll.projects.find((one) => one.id === ${js(project)})`;
    await page.waitFor('the track', `${now}?.tracks.length === 1`, 15000);
    /** open: opens the menu, at one place. done: what is so when the click has done its thing. */
    const twice = async (open, label, done) => {
      await open();
      const at = await clickOn(label);
      await page.waitFor(`"${label}" to be done`, done);
      const menu = await open();
      noEndUnder(label, menu, at);
      await page.escape();
      await noMenu();
      return menu;
    };
    const at = '{ x: 60, y: 40 }';
    const ofProject = async () => { await page.eval(`showProjectMenu(${now}, ${at}); 0`); return read(); };
    const first = await ofProject();
    same('the menu of a project', labels(first).filter((label) => label !== 'Stop all…'), ['Open overview', 'New session', 'New track…', 'Rename…', '-', 'Search in this project', 'Open folder', 'More', '-', 'Set aside', 'Mark as done', 'Remove project…']);
    await page.escape();
    const ofTrack = async () => { await page.eval(`showContextMenu(trackMenuItems(${now}, ${now}.tracks[0]), ${at}); 0`); return read(); };
    await twice(ofTrack, 'Mark as done', `${now}.tracks[0].status === 'done'`);
    const track = await twice(ofTrack, 'Reopen track', `${now}.tracks[0].status !== 'done'`);
    same('the menu of a track', labels(track), ['Resume latest', 'New session', 'Rename…', 'More', '-', 'Mark as done', 'Delete track']);
    await twice(ofProject, 'Mark as done', `${now}.status === 'done'`);
    await twice(ofProject, 'Reopen project', `${now}.status !== 'done'`);
    // Once set aside, "Bring back" has the place of "Set aside", and the rows below stay.
    await page.eval(`window.api.updateProject(${js(project)}, { snoozedUntil: new Date(Date.now() + 3600000).toISOString() }).then(() => loadProjects())`);
    await page.waitFor('it to be set aside', `isProjectSnoozed(${now})`);
    const aside = await ofProject();
    same('the length of its menu', aside.length, first.length);
    await page.escape();
    await twice(ofProject, 'Bring back', `!isProjectSnoozed(${now})`);
    // A session: archived and back, while it does not run.
    await page.eval(`window.api.stopSession(${js(boat.id)})`);
    await page.waitFor('it to end', `!isSessionRunning(${js(boat.id)})`, 15000);
    const ofSession = async () => { await page.eval(`openSessionMenu(sessionMap.get(${js(boat.id)}), ${at}); 0`); return read(); };
    const archived = await twice(ofSession, 'Archive', `!!sessionMap.get(${js(boat.id)}).archived`);
    same('the last entry of an archived one', archived.at(-1).label, 'Delete for good…');
    await twice(ofSession, 'Unarchive', `!sessionMap.get(${js(boat.id)}).archived`);
  });

  await check('every menu fits into the smallest window without a scrollbar, and "More" opens at once under the pointer', async () => {
    const now = `cachedProjectTreeAll.projects.find((one) => one.id === ${js(project)})`;
    const folder = `cachedAllProjects.find((one) => one.projectPath === ${js(run.harbor)})`;
    const at = '{ x: 60, y: 40 }';
    const menus = {
      'of a session': `openSessionMenu(sessionMap.get(${js(wall.id)}), ${at})`,
      'of an archived session': `openSessionMenu({ ...sessionMap.get(${js(boat.id)}), archived: 1 }, ${at})`,
      'of a folder': `openHeaderMenu(${folder}, ${at})`,
      'of a project': `showProjectMenu(${now}, ${at})`,
      'of a track': `showContextMenu(trackMenuItems(${now}, ${now}.tracks[0]), ${at})`,
      'of the view': `document.getElementById('view-menu-btn').click()`,
      'beside +': `document.getElementById('new-menu-btn').click()`,
      'of the terminal header': `document.getElementById('header-more-btn').click()`,
    };
    await page.click(`${row(wall)} .session-summary`, wall.title);
    for (const where of SIZES) {
      await size(where);
      await sleep(200);
      for (const [name, open] of Object.entries(menus)) {
        await page.eval(`${open}; 0`);
        await read();
        const wrong = `[...document.querySelectorAll('.ctx-menu')].filter((menu) => { const box = menu.getBoundingClientRect(); return menu.scrollHeight > menu.clientHeight + 1 || box.top < 0 || box.left < 0 || box.bottom > innerHeight || box.right > innerWidth; }).length`;
        same(`the menu ${name} at ${where}: too large`, await page.eval(wrong), 0);
        if (await page.eval(`!!(${itemOf('More')})`)) {
          const to = await page.eval(`(() => { const box = (${itemOf('More')}).getBoundingClientRect(); return { x: box.left + 20, y: box.top + 12 }; })()`);
          await mouse('mouseMoved', to);
          await page.waitFor(`"More" ${name} to open`, `!!document.querySelector('.ctx-submenu')`, 1000);
          same(`behind "More" ${name} at ${where}: too large`, await page.eval(wrong), 0);
          if (name === 'of a session' && where === SIZES[2]) await picture();
        }
        if (where === SIZES[0]) { // smaller while it is open, and large again
          await size(SIZES[1]);
          await page.waitFor(`the menu ${name} to come into the smaller window`, `${wrong} === 0`, 2000);
          await size(where);
        }
        await page.eval('closeContextMenu()');
        await mouse('mouseMoved', { x: 5, y: 5 });
      }
      // Right-clicked in the corner it opens beside the pointer: "Delete track" asks nothing.
      const under = await page.eval(`(() => { const x = innerWidth - 20; const y = innerHeight - 20; showContextMenu(trackMenuItems(${now}, ${now}.tracks[0]), { x, y }); const label = document.elementFromPoint(x, y)?.closest('.ctx-item')?.textContent || ''; closeContextMenu(); return label; })()`);
      same(`under the pointer in the corner at ${where}`, under, '');
    }
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 120000 };
