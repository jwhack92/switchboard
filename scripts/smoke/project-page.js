'use strict';

// Part of the set of small-gets-5.js: the Overview of a project at its first look
// (public/projects-view.js, project-page.css): what waits, one card for all without
// tracks, nothing that moves once it is there, and a folder that is gone.

const fs = require('fs');
const path = require('path');
const { shown } = require('./checks');

async function checkProjectPage({ run, page, picture, narrow, session }) {
  const id = JSON.stringify(session.id);
  const text = (selector) => `(document.querySelector(${JSON.stringify(selector)})?.textContent.trim() ?? '')`;
  const made = [];
  const make = async (name, folder) => {
    const result = await page.eval(`window.api.createProject({ name: ${JSON.stringify(name)}, folders: [{ path: ${JSON.stringify(folder)}, mode: 'in-place' }] })`);
    if (result.error) throw new Error(result.error);
    await page.eval('loadProjects()');
    const node = await page.waitFor('the project', `(({ id, root } = {}) => id && { id, root })(cachedProjectTreeAll.projects.find((one) => one.name === ${JSON.stringify(name)}))`);
    made.push(node.id);
    return node;
  };
  const open = (project) => page.eval(`selectProject(${JSON.stringify(project.id)}, { tab: 'overview' }); 1`);
  const pier = path.join(run.root, 'work', 'pier');
  try {
    fs.mkdirSync(pier);
    const project = await make('Smoke page', pier);
    fs.writeFileSync(path.join(project.root, 'plan-tracker.md'), '# Plan\n\n## Phase 1: Paint\n- [ ] Buy paint\n');
    fs.writeFileSync(path.join(project.root, 'todos.md'), '- [ ] Order rope\n');
    await page.eval(`window.api.setSessionAssignment(${id}, ${JSON.stringify(project.id)}, null).then(() => loadProjects())`);
    await page.eval(`document.querySelector('.sidebar-tab[data-tab="projects"]').click()`);

    // Every place a card had, from the first frame on. Without a wait for time: the last part to come is the list of files.
    const places = await page.eval(`(async () => {
      projectsUi.files.clear(); recentFilesByProject.clear();
      const seen = {}; let ends = 0;
      selectProject(${JSON.stringify(project.id)}, { tab: 'overview' });
      for (let i = 0; i < 2000 && ends < 10; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        for (const el of document.querySelectorAll('#ws-side .ws-card:not([hidden]), .tcard')) {
          const name = el.querySelector('.ws-card-title')?.textContent || 'sessions';
          (seen[name] ??= new Set()).add(Math.round(el.getBoundingClientRect().top));
        }
        if (document.querySelector('.ws-recent-file')) ends++;
      }
      return Object.entries(seen).map(([name, tops]) => [name, [...tops]]);
    })()`, 30000);
    if (places.map(([name]) => name).sort().join() !== 'Plan,Recent files,Todos,sessions') throw new Error(`the cards: ${places.map(([name]) => name)}`);
    const moved = places.filter(([, tops]) => tops.length > 1);
    if (moved.length) throw new Error(`these moved while the page loaded: ${JSON.stringify(moved)}`);

    await page.waitFor('one card with the session and no head', `${text('.ws-section-title')} === 'Sessions' && !document.querySelector('.tcard-h') && ${text('.tcard .pane-title')} === ${JSON.stringify(session.title)}`);
    if (await page.eval(text('.ws-state'))) throw new Error('something is said of a session at rest');
    // Behind "+ 1 more" until it waits for the user.
    await page.eval(`window.smokeCount = visibleSessionCount; visibleSessionCount = 0; renderOverview(); 1`);
    if (await page.eval(`!!document.querySelector('.tcard .pane-title')`)) throw new Error('it is not behind "+ 1 more"');
    await page.eval(`window.smokeState = stateForSession; stateForSession = (one) => (one?.sessionId === ${id} ? { ...smokeState(one), state: 'attention', alarm: true } : smokeState(one)); updateProjectStatusDots(); 1`);
    if (await page.eval(text('.tcard .pane-title')) !== session.title) throw new Error('one that waits stays behind "+ 1 more"');
    await page.eval('visibleSessionCount = smokeCount; 1');
    if (await page.eval(text('.ws-state')) !== '1 needs you') throw new Error(await page.eval(text('.ws-state')));
    await picture();
    await narrow('project', '#project-viewer .ws-header, #project-viewer .ws-header *, .ws-body *');

    // With a track, the card of those that are in none is there only while it has some.
    await page.eval(`window.api.createTrack(${JSON.stringify(project.id)}, { name: 'Lamps' }).then(() => loadProjects())`);
    await page.waitFor('both cards', `${text('.ws-section-title')} === 'Tracks' && document.querySelectorAll('.tcard:not([hidden])').length === 2`);
    await page.eval(`window.api.setSessionAssignment(${id}, null, null).then(() => loadProjects())`);
    await page.waitFor('only the track', `!(${shown('.tcard--general')}) && (${shown('.tcard:not(.tcard--general)')})`);

    fs.rmSync(pier, { recursive: true, force: true });
    fs.rmSync(project.root, { recursive: true, force: true });
    await page.eval('projectsUi.files.clear(); projectsUi.git.clear(); recentFilesByProject.clear(); 1');
    const gone = await page.eval(`window.api.getProjectGitStatus(${JSON.stringify(project.id)}, { force: true })`);
    if (!gone.byPath[pier]?.gone) throw new Error(`the folder: ${JSON.stringify(gone)}`);
    await open(project);
    await page.waitFor('words about both folders', `${text('.ws-chip-label')}.endsWith('folder gone') && ${text('#ws-side')}.includes('The folder of the project is not there') && document.querySelectorAll('#ws-side .ws-card').length === 1`);
  } finally {
    await page.eval('if (window.smokeCount !== undefined) visibleSessionCount = window.smokeCount; if (window.smokeState) { stateForSession = window.smokeState; delete window.smokeState; } 1');
    for (const one of made) await page.eval(`window.api.deleteProject(${JSON.stringify(one)}).then(() => loadProjects())`);
    await page.eval(`document.querySelector('.sidebar-tab[data-tab="sessions"]').click()`);
  }
}

module.exports = { checkProjectPage };
