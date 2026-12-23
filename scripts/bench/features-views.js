'use strict';

// The views that the comparison (features.js) opens and closes. Each part is an
// expression for the page:
//
//   needs   the app has the view; an app from before it does not, and it is left out
//   open    shown: true once it is there with what is in it
//   close   gone: true once it is away (default: not shown)
//
// ctx in the page (window.__benchCtx): { id, row, project, file }, a running session
// of this window, its row, a project with a repository, and a file.
// A new view gets a line here; everything else follows.

const visible = (selector) => `!!document.querySelector(${JSON.stringify(selector)})?.offsetParent`;
// fixed layers have no offsetParent
const there = (selector) => `!!document.querySelector(${JSON.stringify(selector)})?.getClientRects().length`;
const tab = (name) => `document.querySelector('.sidebar-tab[data-tab="${name}"]').click()`;
const has = (name) => `typeof ${name} !== 'undefined'`;
const TERMINAL = 'openSessions.get(__benchCtx.id)?.element.getClientRects().length > 0';
const ESCAPE = `(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true }))`;
const page = (name, shown) => ({ name, open: tab(name.toLowerCase().replace('agent files', 'memory')), shown, close: tab('sessions'), gone: TERMINAL });
const panel = (name, needs, open, selector) => ({ name, needs, open, shown: there(selector), close: 'historyPanel.close()' });

const VIEWS = [
  page('Projects', `${visible('#projects-content')} && document.querySelector('#projects-content').childElementCount > 0`),
  page('Plans', visible('#plans-content')),
  page('Agent Files', `${visible('#memory-content')} && document.querySelector('#memory-content').childElementCount > 0`),
  page('Stats', `${visible('#stats-viewer')} && document.querySelector('#stats-viewer').textContent.trim() !== ''`),
  { name: 'Project, tab Git', open: `${tab('projects')}; selectProject(__benchCtx.project, { tab: 'git' })`, shown: there('.git-file-row'), close: tab('sessions'), gone: `!(${visible('#project-viewer')})` },
  { name: 'Settings', open: `document.getElementById('global-settings-btn').click()`, shown: there('#sv-perm-mode'), close: `(document.getElementById('sv-cancel-btn') || document.getElementById('settings-close')).click()`, gone: `!(${visible('#settings-viewer')})` },
  { name: 'Message history', open: 'showJsonlViewer(sessionMap.get(__benchCtx.id))', shown: `${visible('#jsonl-viewer')} && document.getElementById('jsonl-viewer-body').textContent.includes('Answer')`, close: 'hideAllViewers(); showSession(__benchCtx.id)', gone: TERMINAL },
  { name: 'Grid', open: 'toggleGridView()', shown: there('.grid-card'), close: 'toggleGridView()', gone: `!document.querySelector('.grid-card')` },
  { name: 'Files panel', open: `document.querySelector('.fp-files-btn').click()`, shown: there('.file-browser-row'), close: `document.querySelector('.fp-files-btn').click()`, gone: `!document.getElementById('file-panel').classList.contains('open')` },
  { name: 'File in the panel', open: 'openFileInPanel(__benchCtx.id, __benchCtx.file)', shown: there('#file-panel-viewer .cm-content, #file-panel-viewer .markdown-preview, #file-panel-viewer [class*="preview"]'), close: `document.querySelector('#file-panel-viewer .fp-close-btn').click()`, gone: `!document.getElementById('file-panel').classList.contains('open')` },
  { name: 'Search in the list', open: `document.getElementById('search-input').value = 'quokkaferry'; document.getElementById('search-input').dispatchEvent(new Event('input', { bubbles: true }))`, shown: 'searchMatchIds !== null', close: 'clearSearch()', gone: 'searchMatchIds === null' },
  { name: 'New session, options', open: 'void showNewSessionDialog(cachedAllProjects[0])', shown: there('.new-session-overlay'), close: `document.querySelector('.new-session-overlay .new-session-cancel-btn').click()`, gone: `!document.querySelector('.new-session-overlay')` },

  // From here on: views the app did not have at b5bfedf4.
  { name: 'Quick switcher', needs: has('openQuickSwitcher'), open: 'openQuickSwitcher()', shown: there('.quick-switch'), close: 'quickSwitcher.close()' },
  { name: 'Processes', needs: has('openProcessView'), open: 'openProcessView()', shown: there('.process-view-item'), close: 'processView.close()', gone: `!document.querySelector('.process-view')` },
  panel('Git history', has('openSessionHistory'), 'openSessionHistory(__benchCtx.id)', '.gg-panel .gg-subject'),
  panel('Help', 'window.Help', 'Help.open()', '.help'),
  panel('Since you were away', 'window.WhileAway', 'WhileAway.open()', '.wa-view'),
  panel('Scheduled tasks', 'window.SchedulesPage', 'SchedulesPage.open()', '.gg-panel'),
  { name: 'Waiting for you', needs: 'window.AnswerOutside', open: 'AnswerOutside.open()', shown: there('.ao-box'), close: 'AnswerOutside.close()' },
  { name: 'New session field', needs: 'window.StartBox', open: 'StartBox.open()', shown: there('.start-box-overlay'), close: 'StartBox.close()' },
  { name: 'Saved prompts', needs: 'window.SavedPrompts', open: 'SavedPrompts.openForSession()', shown: there('.sp-list'), close: ESCAPE },
  { name: 'Recent files', needs: 'window.RecentFiles', open: `document.querySelector('#recent-files-list') || RecentFiles.toggle()`, shown: there('#recent-files-list'), close: 'RecentFiles.close()' },
  { name: 'View menu', needs: `document.getElementById('view-menu-btn')`, open: `document.getElementById('view-menu-btn').click()`, shown: there('.ctx-menu'), close: 'closeOpenMenus()' },
  { name: 'Menu of a session', needs: has('openSessionMenu'), open: 'openSessionMenu(sessionMap.get(__benchCtx.id), { x: 100, y: 100 })', shown: there('.ctx-menu'), close: 'closeOpenMenus()' },
].map((view) => ({ needs: 'true', gone: `!(${view.shown})`, ...view }));

module.exports = { VIEWS };
