'use strict';
// The Sessions list on a page without a browser: public/sidebar.js with the real
// sidebar-model.js, list-stays.js, sidebar-motion.js, sidebar-keys.js and fold-all.js, and what is around them
// faked. morphdom is a plain exchange of the elements, so what it does to rows that
// move is not tested here (scripts/standin does that in a browser).
//
//   const page = listPage({ projects: [{ projectPath, sessions: [{ sessionId, modified }] }] });
//   page.lines()          what one sees from top to bottom, two spaces for each level
//   page.click('ph-…')    the element with that id
//   page.scrolls          how often anything asked to be scrolled to
//   page.shownUnder       the ids of the lines that asked for a row under them to be in view
//   listPage({ onTop: true, stored })  with the active sessions on top (active-top.js); stored: the localStorage
//   page.show('id')       another session comes on screen; the list is drawn when that asks for it

const fs = require('fs');
const path = require('path');
const { ROOT, cut, load } = require('./source-cut');
const { keyPage } = require('./key-page');
const { nestWorktrees, worktreeName, repositoryOf, samePathKey, WORKTREE_PATH } = require('../public/worktree-groups');

const read = (file) => fs.readFileSync(path.join(ROOT, 'public', file), 'utf8');
/** The filters of the View menu as they ship, without the menu. */
const VIEW_FILTERS = `{ const api = window.ViewMenu = {}, paint = () => {};
${cut('public/view-menu.js', '  const flagsNow = ', '  const scriptedNow = ')} }`;
const kebab = (name) => 'data-' + name.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

function listPage({ projects, storage = {}, onTop = false, stored = {}, ...globals }) {
  const page = keyPage();
  const { document } = page;
  const state = { projects, scrolls: 0, shownUnder: [] };

  const createElement = document.createElement;
  /** What sidebar.js needs of an element beyond what keys do. */
  document.createElement = (tag) => {
    const el = createElement(tag);
    el.dataset = new Proxy(el.attrs, { get: (attrs, name) => attrs[kebab(name)], set: (attrs, name, value) => { attrs[kebab(name)] = String(value); return true; } });
    Object.defineProperty(el.classList, 0, { get: () => el.className.split(' ')[0] });
    Object.defineProperties(el, {
      childNodes: { get: () => el.children },
      childElementCount: { get: () => el.children.length },
      nextElementSibling: { get: () => el.parentElement?.children[el.parentElement.children.indexOf(el) + 1] || null },
      innerHTML: { set: (html) => fill(el, html) },
      getClientRects: { value: () => (isSeen(el) ? [{}] : []) },
      scrollIntoView: { value: () => { state.scrolls += 1; } },
      hasAttribute: { value: (name) => el.getAttribute(name) !== null },
      before: { value: (other) => { el.after(other); other.after(el); } },
      isEqualNode: { value: () => false },
      cloneNode: { value: (deep) => copy(el, deep) },
      prepend: { value: (child) => { const rest = el.children.slice(); el.replaceChildren(child, ...rest); } },
    });
    el.style ||= {};
    // Custom properties, as the page has them.
    Object.defineProperties(el.style, { getPropertyValue: { value: (name) => el.style[name] || '' }, setProperty: { value: (name, value) => { el.style[name] = value; } } });
    el.append = (...all) => { for (const child of all) { if (typeof child === 'string') el.text += child; else el.appendChild(child); } };
    return el;
  };
  const isSeen = (el) => {
    for (let at = el; at; at = at.parentElement) {
      const head = at.parentElement?.children[at.parentElement.children.indexOf(at) - 1];
      if (at.hidden || (head && head.classList.contains('collapsed'))) return false;
    }
    return el.isConnected;
  };
  function copy(el, deep) {
    const made = document.createElement(el.tagName);
    Object.assign(made, { id: el.id, className: el.className, text: el.text });
    Object.assign(made.attrs, el.attrs);
    if (deep) made.append(...el.children.map((child) => child.cloneNode(true)));
    return made;
  }
  function fill(el, html) {
    el.replaceChildren();
    let at = el;
    for (const [, end, tag, attrs, text] of html.replace(/&#9660;/g, '▼').matchAll(/<(\/?)([\w-]+)([^>]*)>|([^<]+)/g)) {
      if (text) at.text += text;
      else if (end) at = at.parentElement;
      else {
        const child = document.createElement(tag);
        child.className = /class="([^"]*)"/.exec(attrs)?.[1] || '';
        at.append(child);
        if (!attrs.endsWith('/')) at = child;
      }
    }
  }

  const make = (parent, id) => { const el = document.createElement('div'); el.id = id; parent.append(el); return el; };
  const sidebar = make(document.body, 'sidebar');
  const listSwitch = make(sidebar, 'list-view-switch');    // as in index.html
  for (const [view, text] of [['active', 'Active'], ['all', 'All']]) listSwitch.append(Object.assign(document.createElement('button'), { id: `list-switch-${view}`, text }));
  for (const button of listSwitch.children) button.dataset.view = button.id.split('-').pop();
  const list = make(sidebar, 'sidebar-content');
  document.getElementById = (id) => document.body.querySelector('#' + id);
  document.hidden = true;    // nothing slides
  document.getSelection = () => ({ isCollapsed: true });

  const nothing = () => {};
  /** The parts of a row that a card changes. */
  const rowOf = (name) => {
    const row = Object.assign(document.createElement('div'), { className: 'session-row' });
    for (const [className, text] of [['session-summary', name], ['session-marks', ''], ['session-data', ''], ['session-actions', '']]) row.append(Object.assign(document.createElement('span'), { className, text }));
    return row;
  };
  const withFolder = (row, label) => { row.append(Object.assign(document.createElement('span'), { className: 'session-folder', text: label || '' })); return row; };
  const block = () => document.createElement('div');
  const store = (kept) => ({ getItem: (key) => kept[key] ?? null, setItem: (key, value) => { kept[key] = value; }, removeItem: (key) => { delete kept[key]; } });
  const context = load(['var window = globalThis;', ...(onTop ? [VIEW_FILTERS] : []), ...['sidebar-model.js', 'list-stays.js', 'sidebar-motion.js', 'sidebar-keys.js', ...(onTop ? ['active-model.js', 'card-texts.js', 'active-top.js'] : []), 'sidebar.js', 'fold-all.js'].map(read)].join('\n'), {
    file: 'public/sidebar.js',
    globals: {
      document, setTimeout, clearTimeout, performance, addEventListener: nothing, SessionState: require('../public/session-state'),
      sessionStorage: store(storage), localStorage: store(stored),
      projectReload: { isOnScreen: () => true }, ListHand: { priorIds: () => [] },
      MutationObserver: class { observe() {} }, ignoreHeldKey: nothing, focusSessionView: nothing,
      sidebarContent: list, openSessions: new Map(), activeSessionId: null, activePtyIds: new Set(), pendingSessions: new Map(), sessionMap: new Map(), sessionSignals: new Map(),
      searchMatchIds: null, activeTab: 'sessions', searchInput: Object.assign(document.createElement('input'), { value: '' }), SidebarModel: require('../public/sidebar-model'),
      leaveSearchBox: () => { context.openSessions.get(context.activeSessionId)?.terminal.focus(); },
      clearSearch: () => { context.searchInput.value = ''; context.searchMatchIds = null; context.refreshSidebar(); }, showStarredOnly: false, showRunningOnly: false, showTodayOnly: false, showScheduledOnly: false, showArchived: false,
      visibleSessionCount: 3, sessionMaxAgeDays: 3, responseReadySessions: new Set(), projectOrder: projects.map((p) => p.projectPath),
      ICONS: { archive: () => '' }, PICONS: { plus: () => '', dots: () => '' }, runsElsewhere: () => false, isSessionSetAside: () => false, stateForSession: () => ({ state: '' }), stateForId: () => ({ state: '' }), showSessionState: nothing,
      escapeHtml: (s) => s, stampHtml: (el, html) => fill(el, html || ''), folderDisplayName: (p) => p.split('/').pop(), shortProjectPath: (p) => p.split('/').pop(), isScratchFolder: () => false,
      ListPlace: { filter: (_was, _is, change) => change(), showUnder: (line, enough) => { if (enough) state.shownUnder.push(line.id); else state.scrolls += 1; }, keepAt: (_id, change) => change() }, projectsLoadedOnce: true,
      nestWorktrees, worktreeName, repositoryOf, samePathKey, WORKTREE_PATH, devicePixelRatio: 1, ProjectStars: { has: () => false, first: (paths) => paths },
      ListViews: { now: () => ({ group: 'folder', order: 'used' }), sorted: (_group, sessions) => sessions, refold: nothing, build: () => [], shortLabels: (labels) => labels, rowWithFolder: (session, label) => withFolder(context.buildSessionItem(session), label) },
      FolderGroupsView: { folderBlocks: (placed, draw) => placed.map(draw), seat: nothing, foldAll: nothing },
      paintCountLine: nothing, buildRollup: block, buildRowlessGroup: () => null, layoutSidebar: nothing, SidebarDetails: { refresh: nothing, branchText: () => '' },
      morphdom: (from, to, { onBeforeElUpdated }) => {
        for (const el of to.querySelectorAll('.project-header, .worktree-header, .sessions-more-toggle')) {
          const was = el.id && document.getElementById(el.id);
          if (was) onBeforeElUpdated(was, el);
        }
        from.replaceChildren(...to.children);
      },
      ...globals,
    },
  });
  Object.assign(context, {
    addHeaderButtons: (header) => header.append(Object.assign(document.createElement('button'), { className: 'project-new-btn' })),
    bindHeaderButtons: nothing,
    buildSessionItem: ({ sessionId }) => {
      const row = Object.assign(document.createElement('div'), { id: 'si-' + sessionId, className: 'session-item' });
      row.append(rowOf(sessionId));
      row.dataset.sessionId = sessionId;
      return row;
    },
    refreshSidebar: () => {
      const found = context.searchMatchIds;
      const left = found && state.projects.map((p) => ({ ...p, sessions: p.sessions.filter((s) => found.has(s.sessionId)) })).filter((p) => p.sessions.length);
      context.renderProjects(left || state.projects, false, state.projects);
    },
  });

  const LINES = '.project-header, .worktree-header, .session-item, .sessions-more-toggle, .older-fold-head, .others-head';
  const lines = () => list.querySelectorAll(LINES).filter(isSeen).map((el) => {
    let depth = 0;
    for (let at = el.parentElement; at !== list; at = at.parentElement) if (at.matches('.project-sessions, .worktree-sessions, .older-folders, .sessions-older')) depth += 1;
    return '  '.repeat(depth) + el.textContent.replace('▼', '').trim();
  });
  const click = (id) => {
    const el = document.getElementById(id);
    if (!el) throw new Error(`nothing with the id ${id}`);
    el.click();
  };
  /** As setActiveSession() of app.js does it. Answers when what that asked for is done. */
  const show = async (id) => {
    context.activeSessionId = id;
    context.window.ListStays.screenChanged();
    context.window.ActiveTop?.screenChanged();
    await new Promise((resolve) => setTimeout(resolve));
  };
  context.refreshSidebar();
  return Object.assign(state, { page, context, list, storage, lines, click, show, draw: () => context.refreshSidebar(), byId: document.getElementById,
    ids: () => list.querySelectorAll('div').map((el) => el.id).filter(Boolean),
    over: (yes) => page.dispatch(document.getElementById('sidebar'), { type: yes ? 'pointerenter' : 'pointerleave' }) });
}

module.exports = { listPage };
