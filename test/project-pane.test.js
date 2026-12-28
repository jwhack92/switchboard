'use strict';
// What stands in the main pane when a session comes on screen on the Projects
// tab, and when that tab is left. public/projects-view.js as it ships.

const test = require('node:test');
const assert = require('node:assert/strict');

const { cut, load } = require('../test-support/source-cut');

const PANE = [
  cut('public/projects-view.js', '/** Hide every piece of project chrome.', "/** Restore this project's own last view"),
  cut('public/projects-view.js', '/** Called when the user leaves the Projects tab. */', '/**\n * Re-render whatever project view'),
  cut('public/projects-view.js', '/** Called at the end of showSession().', '/**\n * Called by showTaskLog.'),
].join('\n');

function boot({ tab = 'projects', grid = false, open = [], active = null, filed = ['a'], shown = 'projectViewer' } = {}) {
  const calls = [];
  const names = ['projectViewer', 'planViewer', 'statsViewer', 'memoryViewer', 'settingsViewer', 'jsonlViewer', 'terminalArea', 'placeholder'];
  const views = Object.fromEntries(names.map((name) => [name, { style: { display: name === shown ? '' : 'none' } }]));
  const page = load(PANE, {
    file: 'public/projects-view.js',
    globals: {
      ...views, activeTab: tab, gridViewActive: grid, activeTaskView: null, activeSessionId: active, openSessions: new Map(open.map((id) => [id, {}])),
      sessionMap: new Map(['a', 'b'].map((id) => [id, { sessionId: id }])),
      projectForSession: (session) => (filed.includes(session?.sessionId) ? { project: { id: 'p' } } : null),
      enterWorking: (project, session) => { views.projectViewer.style.display = 'none'; calls.push(['around', project.id, session.sessionId]); },
      markGridCardAgain() {},
      leaveWorking: () => calls.push(['alone']),
    },
  });
  return { page, calls, onScreen: () => names.filter((name) => views[name].style.display !== 'none') };
}

test('a session of a project comes on screen with its project around it', () => {
  const { page, calls, onScreen } = boot();
  page.onSessionShown('a');
  assert.deepEqual(calls, [['around', 'p', 'a']]);
  assert.deepEqual(onScreen(), []);
});

test('one that is in no project, and the grid, take the page of the project off the screen', () => {
  for (const [options, id] of [[{}, 'b'], [{ grid: true }, 'a']]) {
    const { page, calls, onScreen } = boot(options);
    page.onSessionShown(id);
    assert.deepEqual(calls, [['alone']]);
    assert.deepEqual(onScreen(), [], 'the page would lie beside the terminals');
  }
  const { page, calls } = boot({ tab: 'sessions' });
  page.onSessionShown('a');
  assert.deepEqual(calls, []);
});

test('from the page of a project to the Notes the pane is not left empty', () => {
  const after = (options) => {
    const { page, onScreen } = boot(options);
    page.leaveProjectViews();
    page.showPaneAfterProject();
    return onScreen();
  };
  assert.deepEqual(after({}), ['terminalArea', 'placeholder']);
  assert.deepEqual(after({ open: ['a'], active: 'a' }), ['terminalArea']);
  assert.deepEqual(after({ grid: true }), ['terminalArea']);
  assert.deepEqual(after({ shown: 'settingsViewer' }), ['settingsViewer'], 'what else is open stays');
});

test('from the overview of all projects to the Notes, the overview goes and what was under it is back', () => {
  for (const [options, left] of [[{}, ['terminalArea', 'placeholder']], [{ open: ['a'], active: 'a' }, ['terminalArea']]]) {
    const { page, onScreen } = boot(options);
    let isOpen = true;
    page.ProjectsOverview = { isOpen: () => isOpen, hide: () => { isOpen = false; } };
    page.leaveProjectViews();
    page.showPaneAfterProject();
    assert.equal(isOpen, false);
    assert.deepEqual(onScreen(), left);
  }
});

test('when a session takes the place of the page of its project, the window has its name again', () => {
  const titled = [];
  const viewer = { style: { display: 'flex' } };
  const el = { style: {}, classList: { add() {} } };
  const page = load(cut('public/projects-view.js', 'function enterWorking(project, session) {', '// --- Pane width'), {
    file: 'public/projects-view.js',
    globals: {
      projectsUi: { selectedProjectId: 'p', trackByProject: {}, working: true }, projectViewer: viewer, mainEl: el, projectStrip: el, projectPanes: el,
      rememberProjectSession() {}, saveProjectsUi() {}, applyPaneWidth() {}, renderStrip() {}, renderPanes() {},
      showWindowTitle: () => titled.push(viewer.style.display),
    },
  });
  page.enterWorking({ id: 'p' }, { sessionId: 'a' });
  assert.deepEqual(titled, ['none'], 'asked once the page is away: the title goes by what is shown');
});
