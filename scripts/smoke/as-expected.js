'use strict';

// A set of its own with `--all`: what a click on the Projects tab does is what somebody
// expects who has never read a word about it. The place in a list stays, "+ 5 more" shows
// five more, a second press closes what the first opened, and what was typed is not lost.
// Alone: npm run smoke -- --as-expected

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { App, sleep } = require('./app');
const { shown, choose, createChecks } = require('./checks');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const SESSIONS = Array.from({ length: 16 }, (_, i) => ({ id: `ab${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title: `Paint plank ${i + 1}` }));
const PROJECTS = 24; // more than the window has room for
const BRANCHES = 3;

function fill(run) {
  const dir = path.join(run.home, '.claude', 'projects', encodeProjectPath(run.harbor));
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(run.home, '.claude', 'sessions'), { recursive: true }); // the stand-in keeps its status there
  SESSIONS.forEach(({ id, title }, i) => fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd: run.harbor, title, startMs: Date.now() - (i + 1) * 3600000 })));
  const git = (at, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args],
    { cwd: run.harbor, env: { ...run.env, GIT_AUTHOR_DATE: at, GIT_COMMITTER_DATE: at }, stdio: 'pipe' });
  const day = (n) => `2026-05-${String(n).padStart(2, '0')}T10:00:00Z`;
  git(day(1), 'init', '-q', '-b', 'main');
  for (const name of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(run.harbor, name), 'one\ntwo\n');
  git(day(1), 'add', '.');
  git(day(1), 'commit', '-q', '-m', 'Open the harbor');
  for (let n = 0; n < BRANCHES; n++) {
    git(day(2), 'checkout', '-q', '-b', `lamp-${n}`, 'main');
    git(day(2 + n), 'commit', '-q', '--allow-empty', '-m', `Light lamp ${n}`);
  }
  git(day(9), 'checkout', '-q', 'main');
  for (const name of ['a.txt', 'b.txt']) fs.writeFileSync(path.join(run.harbor, name), 'one\nTWO\n');
  fs.mkdirSync(path.join(run.harbor, '.vscode'));
  fs.writeFileSync(path.join(run.harbor, '.vscode', 'tasks.json'), JSON.stringify({ version: '2.0.0', tasks: [{ label: 'say hello', type: 'shell', command: 'echo hello' }] }));
}

async function runChecks(run, out, results) {
  let app = null;
  let page = null;
  let project = null;
  let root = '';
  const { check, picture } = createChecks({ run, out, results, on: () => ({ app, page }) });
  const js = JSON.stringify;
  const top = (selector) => page.eval(`Math.round(document.querySelector(${js(selector)}).scrollTop)`);
  const scrollTo = (selector, px) => page.eval(`(() => { const el = document.querySelector(${js(selector)}); el.scrollTop = ${px}; return Math.round(el.scrollTop); })()`);
  const open = (tab) => page.eval(`selectProject(${js(project)}, { tab: ${js(tab)} }); 1`);
  const same = (got, wanted, what) => { if (js(got) !== js(wanted)) throw new Error(`${what}: ${js(got)}, not ${js(wanted)}`); };
  /** Of what is fixed to the window: shown() is for the page. */
  const isOpen = (box) => `!!document.querySelector(${js(box)})`;
  const menu = '.ctx-menu';
  const todo = (i) => fs.readFileSync(path.join(root, 'todos.md'), 'utf8').split('\n').filter(Boolean)[i];
  const type = (text) => page.send('Input.insertText', { text });
  /** The button is held as long as a hand holds it: what is drawn anew meanwhile loses the click. */
  const press = async (selector, what) => {
    const at = await page.pointAt(selector, what);
    await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', ...at, button: 'left', clickCount: 1 });
    await sleep(150);
    await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at, button: 'left', clickCount: 1 });
  };

  await check('a list of many projects is scrolled to the last one', async () => {
    app = run.app = new App({ env: run.env, userData: run.userData, logFile: path.join(out, 'app.log') });
    [page] = await app.windows(1);
    await page.waitFor('the lists', 'typeof cachedProjectTreeAll !== "undefined" && !!cachedProjectTreeAll && cachedAllProjects.length > 0', 15000);
    const make = (name, folders) => page.eval(`window.api.createProject(${js({ name, folders })}).then((made) => made.project?.id || Promise.reject(new Error(made.error)))`);
    project = await make('Harbor', [{ path: run.harbor, mode: 'in-place' }]);
    for (let i = 1; i < PROJECTS; i++) await make(`Boat ${i}`, []);
    const tracks = [];
    for (const name of ['Paint', 'Lamps', 'Ropes']) tracks.push(await page.eval(`window.api.createTrack(${js(project)}, { name: ${js(name)}, cwd: null }).then((made) => made.track.id)`));
    for (const [i, { id }] of SESSIONS.entries()) await page.eval(`window.api.setSessionAssignment(${js(id)}, ${js(project)}, ${js(tracks[i % 2])})`);
    await page.eval('loadProjects()');
    root = await page.eval(`findTreeProject(${js(project)}).root`);
    fs.writeFileSync(path.join(root, 'plan-tracker.md'), `# Plan\n\n${Array.from({ length: 16 }, (_, i) => `## Phase ${i + 1}: Part ${i + 1}\n- [ ] Do ${i + 1}\n`).join('\n')}`);
    fs.writeFileSync(path.join(root, 'todos.md'), Array.from({ length: 12 }, (_, i) => `- [ ] Order rope ${i + 1}\n`).join(''));
    await page.click('.sidebar-tab[data-tab="projects"]', 'the Projects tab');
    await page.waitFor('all of them', `document.querySelectorAll('#projects-content .proj-row').length === ${PROJECTS}`);
    await page.click('#projects-content .proj-row:last-child', 'the last project');
    await page.waitFor('its page', `projectsUi.selectedProjectId === document.querySelector('#projects-content .proj-row:last-child').dataset.projectId && (${shown('#project-viewer')})`);
  });
  if (results.at(-1).outcome !== 'PASS') return;

  await check('the projects keep their places while the pointer is on the list', async () => {
    const order = () => page.eval(`[...document.querySelectorAll('#projects-content .proj-row')].map((row) => row.dataset.projectId)`);
    await page.pointAt('#projects-content .proj-row', 'a project');
    const before = await order();
    const last = before.findLast((id) => id !== project); // one without a session goes by its own time
    // What a session that ends does to its project.
    await page.eval(`for (const tree of [cachedProjectTree, cachedProjectTreeAll]) tree.projects.find((one) => one.id === ${js(last)}).lastActivity = new Date(Date.now() + 5000).toISOString(); renderProjectList(); 1`);
    same(await order(), before, 'the order under the pointer');
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 });
    await page.waitFor('the new order', `document.querySelector('#projects-content .proj-row').dataset.projectId === ${js(last)}`);
  });

  await check('the folders of a project do not look like buttons, and a project without one has a button to attach it', async () => {
    await open('overview');
    const frame = (selector) => page.eval(`getComputedStyle(document.querySelector(${js(selector)})).borderTopColor`);
    same(await frame('.ws-chips span.ws-chip'), 'rgba(0, 0, 0, 0)', 'the frame of a folder');
    same(await page.eval(`!!document.querySelector('#ws-add-folder')`), false, '"Attach folder…" beside a folder');
    await page.eval(`selectProject(cachedProjectTreeAll.projects.find((one) => !one.folders?.length).id, { tab: 'overview' }); 1`);
    same(await page.eval(`document.querySelector('#ws-add-folder').matches('button') && getComputedStyle(document.querySelector('#ws-add-folder')).cursor`), 'pointer', 'the pointer on "Attach folder…"');
  });

  await check('"+ 5 more" shows the others in the card, starts nothing, and goes back', async () => {
    await open('overview');
    await page.eval('window.smokeCount = visibleSessionCount; visibleSessionCount = 3; renderOverview(); 1');
    const card = '.tcard:not(.tcard--general)';
    const rows = (count) => page.waitFor(`${count} sessions in the card`, `document.querySelector(${js(card)}).querySelectorAll('.tcard-session').length === ${count}`);
    await rows(3);
    await page.click(`${card} .tcard-more-sessions`, '+ 5 more');
    await rows(8);
    same(await page.eval(`[document.querySelector(${js(`${card} .tcard-more-sessions`)}).textContent, openSessions.size, projectsUi.working]`), ['Show fewer', 0, false], 'after it');
    await picture();
    await page.click(`${card} .tcard-more-sessions`, 'Show fewer');
    await rows(3);
    // The same words at the todos of the side.
    await page.click('#ws-todo-more', '+ 4 more');
    await page.waitFor('all todos, on the same tab', `document.querySelectorAll('#ws-todos .ws-todo').length === 12 && projectTab() === 'overview'`);
    await page.click('#ws-todo-more', 'Show fewer');
    await page.waitFor('eight of them', `document.querySelectorAll('#ws-todos .ws-todo').length === 8`);
  });

  await check('the page of a project stays where it was scrolled when something of it changes', async () => {
    const id = SESSIONS[0].id;
    await page.eval(`window.api.archiveSession(${js(SESSIONS[2].id)}, 1).then(() => loadProjects())`);
    await page.waitFor('one that is archived', `!!document.querySelector('.tcard-archived')`);
    await page.pointAt('.tcard-archived', 'the archived ones');
    const at = await scrollTo('#ws-body', 160);
    if (!at) throw new Error('the page is too short to be scrolled');
    await page.click('.tcard-archived', '1 archived');
    await page.waitFor('it', shown('.tcard-archived-list .tcard-session'));
    same(await top('#ws-body'), at, 'after the archived ones were opened');
    await page.eval(`window.api.renameSession(${js(id)}, 'Paint it blue').then(() => loadProjects())`);
    await page.waitFor('the new name', `[...document.querySelectorAll('.tcard .pane-title')].some((el) => el.textContent === 'Paint it blue')`);
    same(await top('#ws-body'), at, 'after a session was renamed');
    await page.eval(`openSession(sessionMap.get(${js(id)}))`);
    await page.waitFor('a session', 'projectsUi.working', 15000);
    await page.click('#strip-back', 'Overview');
    await page.waitFor('the page', shown('#ws-body'));
    same(await top('#ws-body'), at, 'after a look at a session');
    await open('settings');
    await page.waitFor('the tracks', shown('.ws-trow'));
    await page.eval(`document.querySelector('.ws-settings').style.paddingBottom = '600px'; 1`);
    const low = await scrollTo('#ws-body', 60);
    await page.eval('window.smokeBody = document.querySelector("#ws-body"); 1');
    await page.eval(`document.querySelector('.ws-trow .ws-trow-status').click(); 1`);
    await page.waitFor('the track to be done', `document.querySelector('.ws-trow .ws-trow-status').textContent === 'Reopen' && document.querySelector('#ws-body') !== window.smokeBody`);
    if (!await page.eval('document.querySelector("#ws-body").scrollHeight - document.querySelector("#ws-body").clientHeight >= 60') || low !== 60) return; // a high window has it all in sight
    same(await top('#ws-body'), low, 'after a track was done');
  });

  await check('a new track comes into sight', async () => {
    await open('overview');
    await page.eval('visibleSessionCount = 8; renderOverview(); document.querySelector("#ws-body").scrollTop = 0; 1');
    await page.click('#ws-more', 'More');
    await choose(page, 'New track');
    await type('Hinges');
    await page.enter();
    await page.waitFor('it on screen', `(() => {
      const card = [...document.querySelectorAll('.tcard')].find((el) => el.querySelector('.tcard-name')?.textContent === 'Hinges');
      const [box, frame] = [card?.getBoundingClientRect(), document.querySelector('#ws-body').getBoundingClientRect()];
      return !!box && box.top >= frame.top && box.bottom <= frame.bottom + 1;
    })()`);
  });

  await check('a second press on a button closes what the first one opened', async () => {
    await open('overview');
    for (const [button, box] of [['#ws-new', menu], ['#ws-more', menu], ['#ws-tasks', '.task-popover']]) {
      await page.click(button, button);
      await page.waitFor(`the menu of ${button}`, isOpen(box));
      await press(button, button);
      await sleep(300); // one that comes back comes at the click, or a moment after it
      if (await page.eval(isOpen(box))) throw new Error(`${button} opened it again`);
      await page.click(button, button);
      await page.waitFor(`the menu of ${button} at the third press`, isOpen(box));
      await page.escape();
      await page.waitFor('it to close', `!${isOpen(box)}`);
    }
  });

  await check('a task that was confirmed says so no more', async () => {
    await page.click('#ws-tasks', 'Tasks');
    await page.waitFor('the task', isOpen('.task-popover .task-row-unconfirmed'));
    await page.click('.task-popover .task-row-action', 'Run');
    await page.click('.task-confirm-allow-btn', 'Run task');
    await page.waitFor('it to be over', `document.querySelector('.task-popover .task-row-state')?.textContent === 'Exited 0' && !document.querySelector('.task-popover .task-row-unconfirmed')`);
    await page.escape();
  });

  await check('a todo that is edited is saved when it is left, and the click that left it counts', async () => {
    await open('overview');
    await page.eval('document.querySelector("#ws-body").scrollTop = 0; 1');
    await press('#ws-todos .ws-item-edit', 'Edit');
    await type('Order chain');
    await press('#ws-todos .ws-todo input[type="checkbox"]', 'its box');
    await page.waitFor('it to be done', `document.getElementById('ws-side').textContent.includes('11 open')`);
    same(todo(0), '- [x] Order chain', 'the file');
    await press('#ws-todos .ws-item-edit', 'Edit');
    await type('Not this');
    await page.escape();
    await page.waitFor('the question before it goes', `document.querySelector('.app-dialog')?.textContent.includes('Discard your changes to this line?')`);
    await sleep(400); // a key sooner than this is none (dialogs.js)
    await page.sayYes();
    await page.waitFor('the line as it was', `!document.querySelector('.ws-todo-edit')`);
    same(todo(1), '- [ ] Order rope 2', 'after Escape');
    // In the settings leaving a field saves it, and Escape leaves it: nothing typed is lost.
    await open('settings');
    await page.click('#ws-set-name', 'the name');
    await type('XX');
    await page.escape();
    await sleep(300);
    same(await page.eval(`[document.querySelector('#ws-set-name').value, findTreeProject(${js(project)}).name]`), ['HarborXX', 'HarborXX'], 'the name after Escape');
    await page.fill('#ws-set-name', 'Harbor', 'the name');
    await page.enter();
    await page.waitFor('the name as it was', `findTreeProject(${js(project)}).name === 'Harbor'`);
  });

  await check('beside a session: the list stays, Todos leads to the todos, and the project to its page', async () => {
    await page.eval(`visibleSessionCount = window.smokeCount; projectsUi.groupBy[${js(project)}] = 'track'; openSession(sessionMap.get(${js(SESSIONS[0].id)}))`);
    await page.waitFor('the session', `projectsUi.working && activeSessionId === ${js(SESSIONS[0].id)} && (${shown('.pane-scroll')})`, 15000);
    await page.eval(`document.querySelector('.pane').style.maxHeight = '320px'; 1`);
    const list = await page.eval(`(() => { projectPanes.style.maxHeight = '320px'; renderPanes(selectedProject()); const el = document.querySelector('.pane-scroll'); el.scrollTop = 9999; return Math.round(el.scrollTop); })()`);
    if (!list) throw new Error('the list of sessions is too short to be scrolled');
    await page.eval('renderPanes(selectedProject()); 1'); // as at every change of any session
    same(await top('.pane-scroll'), list, 'the list after a change');
    await page.eval(`projectPanes.style.maxHeight = ''; 1`);
    await page.click('#pane-todos', 'Todos');
    await page.waitFor('the todos in sight on the tab Plan', `projectTab() === 'plan' && (() => {
      const row = document.querySelector('#ws-plan-todos .ws-todo');
      return !!row && row.getBoundingClientRect().top < innerHeight - 40 && row.getBoundingClientRect().top > 0;
    })()`);
    await picture();
    await page.eval(`showSession(${js(SESSIONS[0].id)}); 1`);
    await page.waitFor('the session again', 'projectsUi.working');
    await page.click(`#proj-${project}`, 'the project');
    await page.waitFor('its page', `!projectsUi.working && (${shown('#project-viewer')})`);
  });

  await check('a branch that is clicked is chosen in the history, also when another one was shown there', async () => {
    const chosen = (subject) => page.waitFor(`"${subject}" chosen`, `document.querySelector('.gg-row.gg-chosen .gg-subject')?.textContent === ${js(subject)} && document.querySelector('.gg-title')?.textContent === ${js(subject)}`);
    const click = async (name) => {
      await open('overview');
      await page.waitFor('the branches', `[...document.querySelectorAll('.pb-name')].some((el) => el.textContent === ${js(name)})`, 15000);
      await page.eval(`[...document.querySelectorAll('.pb-name')].find((el) => el.textContent === ${js(name)}).click(); 1`);
    };
    await click('lamp-1');
    await chosen('Light lamp 1');
    await picture();
    await page.eval(`(() => { const select = document.querySelector('.gg-ref'); select.value = 'refs/heads/lamp-0'; select.dispatchEvent(new Event('change')); })()`);
    await page.waitFor('only that branch', `document.querySelectorAll('.gg-row-commit').length === 2`);
    await click('lamp-2');
    await chosen('Light lamp 2');
  });

  await check('the worktrees stay where they were scrolled when something of the project changes', async () => {
    await page.eval(`setProjectGitView(${js(project)}, 'worktrees'); 1`);
    await open('git');
    await page.waitFor('the main folder', shown('.wt-row'), 15000);
    await page.eval(`document.getElementById('git-workspace-view').style.maxHeight = '120px'; 1`);
    const at = await scrollTo('#git-workspace-view', 40);
    if (at !== 40) throw new Error(`the view is too short to be scrolled: ${at}`);
    await page.eval('window.smokeBody = document.getElementById("git-workspace-view"); 1');
    await sleep(100); // the page hears of a scroll at the next frame
    // As much room again before it is put back: a new page would have it all in sight.
    await page.eval(`window.smokeStyle = document.head.appendChild(Object.assign(document.createElement('style'), { textContent: '#git-workspace-view { max-height: 120px; }' })); loadProjects()`);
    await page.waitFor('the new page', 'document.getElementById("git-workspace-view") !== window.smokeBody');
    same(await top('#git-workspace-view'), at, 'after the project was read again');
    await page.eval('window.smokeStyle.remove(); 1');
  });

  await check('a file that was reviewed is shown again when it is clicked', async () => {
    await page.eval(`setProjectGitView(${js(project)}, 'changes'); 1`);
    await open('git');
    await page.waitFor('a diff', `document.querySelectorAll('.gd-row').length > 0`, 15000);
    await page.click('.gd-reviewed input', 'Reviewed');
    await page.waitFor('it to be folded', `document.querySelectorAll('.gd-row').length === 0`);
    await page.click('.git-file-row:not(.selected)', 'another file');
    await page.waitFor('its diff', `document.querySelectorAll('.gd-row').length > 0`);
    await page.click('.git-file-row.reviewed', 'the first one');
    await page.waitFor('its diff, still marked', `document.querySelectorAll('.gd-row').length > 0 && document.querySelector('.gd-reviewed input').checked && document.querySelector('.git-file-row.selected').matches('.reviewed')`);
  });

  await check('Cancel after Delete leaves the scheduled task open, with what was typed', async () => {
    await page.eval(`window.api.createSchedule(${js({ name: 'Morning', prompt: 'Look at the tide', every: 'day', atHour: 9, atMinute: 0, projectId: project, trackId: null, enabled: false, catchUp: false, cli: null, sessionConfig: {} })}).then(() => refreshSchedules())`);
    await page.eval(`showScheduleDialog({ schedule: cachedSchedules.find((one) => one.name === 'Morning'), project: findTreeProject(${js(project)}) }); 1`);
    await page.fill('#sd-prompt', 'Look at the moon', 'the prompt');
    await page.click('.sd-delete-btn', 'Delete');
    await page.waitFor('the question', isOpen('.app-dialog'));
    await sleep(500); // a key sooner than this is no answer (dialogs.js)
    await page.escape();
    await page.waitFor('it to close', `!document.querySelector('.app-dialog')`);
    same(await page.eval(`document.querySelector('#sd-prompt')?.value`), 'Look at the moon', 'the prompt after it');
    await page.escape();
  });
}

module.exports = { projects: { harbor: 'harbor' }, fill, runChecks, totalMs: 240000 };
