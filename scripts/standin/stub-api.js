// window.api for the stand-in page, answered from the scenario named in the
// address: #scenario=<name>&owner=<a|b>&width=<px>. A call with no answer here
// resolves to null; on* calls keep their callbacks in
// window.__standin.listeners.<name> so a check can fire them.
(function () {
  'use strict';

  const params = new URLSearchParams(location.hash.slice(1));
  const name = params.get('scenario') || 'today';
  const windowId = params.get('owner') === 'b' ? 2 : 1;
  const width = Number(params.get('width')) || 0;
  const listeners = {};
  const standin = window.__standin = { name, listeners, ready: false };

  // Uncaught errors, listed on the page so a broken boot is seen without a console.
  function pageError(text) {
    let list = document.getElementById('__pageErrors');
    if (!list) {
      list = document.createElement('ul');
      list.id = '__pageErrors';
      list.style.cssText = 'position:fixed;right:8px;bottom:30px;z-index:99999;background:#400;color:#fff;padding:8px 24px';
      document.body.appendChild(list);
    }
    const item = document.createElement('li');
    item.textContent = text;
    list.appendChild(item);
  }
  window.addEventListener('error', (e) => {
    const target = e.target && e.target !== window ? e.target.src || e.target.href : '';
    pageError(target ? 'not loaded: ' + target : String(e.message || e.error));
  }, true);
  window.addEventListener('unhandledrejection', (e) => pageError('rejected: ' + String((e.reason && e.reason.stack) || e.reason)));

  const scenario = window.STANDIN_SCENARIOS && window.STANDIN_SCENARIOS[name];
  if (!scenario) pageError('unknown scenario ' + name);
  const data = scenario ? scenario.build(Date.now()) : { projects: [], active: [], signals: {}, order: [] };
  standin.data = data;
  const owners = data.owners || {};
  const contexts = data.contexts || {};

  function ctxState(sessionId) {
    const tokens = contexts[sessionId];
    const state = (data.ultracode || []).includes(sessionId) ? { ultracode: true } : null;
    return {
      sidecar: tokens ? {
        total_input_tokens: tokens, context_window_size: 1000000,
        used_percentage: tokens / 10000, ts: Date.now() / 1000,
      } : null,
      state,
      codes: { sidecar: tokens ? null : 'ENOENT', state: state ? null : 'ENOENT', handoff: null },
      handoffReadable: null,
    };
  }

  // The groups of folders are kept by main's own code (make-standin.js puts it into the page).
  const tell = (channel, ...args) => (listeners[{ 'project-order': 'onProjectOrder', 'folder-groups': 'onFolderGroups' }[channel]] || []).forEach((callback) => callback(structuredClone(args[0])));
  const groupStore = (() => {
    if (!window.STANDIN_MAIN) return null;
    const { createProjectOrder, createFolderGroups } = window.STANDIN_MAIN();
    const kept = { folderGroups: { v: 1, groups: data.groups || [] } };
    const parts = {
      getSetting: (key) => (key === 'folderGroups' ? kept.folderGroups : { v: 1, order: data.order }), broadcast: tell,
      setSetting: (key, value) => { if (key === 'folderGroups') kept.folderGroups = value; else data.order = value.order; },
    };
    return createFolderGroups({ ...parts, projectOrder: createProjectOrder(parts) });
  })();

  const projectList = (showArchived) => data.projects.map(p => ({
    ...p, sessions: p.sessions.filter(s => showArchived || !s.archived),
  }));

  const answers = {
    getSetting: (key) => (key === 'global' ? {} : null),
    getProjectLists: () => ({
      projects: projectList(false), allProjects: projectList(true), tree: data.tree || { projects: [] }, treeAll: data.tree || { projects: [] },
    }),
    getEffectiveSettings: () => ({}),
    sessionBranch: (id) => (data.places || {})[id] || null,
    sessionTurnFiles: (id) => (data.turns || {})[id] || null,
    getActiveSessions: () => data.active,
    getActiveTerminals: () => [],
    getStopStates: () => Object.keys(data.signals).filter(id => data.signals[id].stop),
    getSessionSignals: () => data.signals,
    getProjectOrder: () => data.order,
    // As main does both (project-order.js), for this window alone.
    syncProjectOrder: (paths) => {
      const unknown = (paths || []).filter((p) => !data.order.includes(p));
      const isLast = (p) => p === answers.getScratchPath();
      data.order = [...unknown.filter((p) => !isLast(p)), ...data.order, ...unknown.filter(isLast)];
      return data.order;
    },
    moveProject: (path, before) => {
      if (!data.order.includes(path) || (before !== null && !data.order.includes(before))) return data.order;
      const rest = data.order.filter((p) => p !== path);
      rest.splice(before === null ? rest.length : rest.indexOf(before), 0, path);
      data.order = rest;
      (listeners.onProjectOrder || []).forEach((callback) => callback([...rest]));
      return rest;
    },
    getFolderGroups: () => groupStore?.get() || [],
    changeFolderGroups: (action) => groupStore?.change(action) || null,
    getScratchPath: () => 'C:/work/claude-tmp',
    ensureScratchFolder: () => ({ ok: true, path: 'C:/work/claude-tmp' }),
    getWindowInfo: () => ({
      windowId, windowCount: data.owners ? 2 : 1,
      windows: (data.owners ? [1, 2] : [1]).map(id => ({
        id, focused: id === windowId, minimized: false,
        sessionCount: Object.values(owners).filter(w => w === id).length,
      })),
    }),
    getSessionOwners: () => owners,
    getSessionsElsewhere: () => data.elsewhere || {},
    listSchedules: () => data.schedules || [],
    listTasksForProjects: (paths) => Object.fromEntries(paths.map(p => (
      [p, (data.tasks && data.tasks[p]) || { tasks: [], error: null, hasTaskFile: false }]))),
    getMainFaults: () => [],
    messageAllList: () => data.messageAll || [],
    returnedSessions: () => [],
    getPlans: () => [],
    getHarnesses: () => [],
    getShellProfiles: () => [],
    readCtxState: ctxState,
    readHandoffOff: () => ({ off: false, env: false }),
  };

  const calls = new Map();
  function method(key) {
    if (key === 'setZoomFactor') return () => {};
    if (key === 'getZoomFactor') return () => 1;
    if (/^on[A-Z]/.test(key)) return (callback) => { (listeners[key] || (listeners[key] = [])).push(callback); };
    return async (...args) => (answers[key] ? structuredClone(answers[key](...args)) : null);
  }
  window.api = new Proxy({ platform: 'win32' }, {
    get(target, key) {
      if (typeof key !== 'string' || key === 'then') return undefined;
      if (key in target) return target[key];
      if (!calls.has(key)) calls.set(key, method(key));
      return calls.get(key);
    },
  });

  // What no signal says is put where the app keeps it, once the first render is
  // there: which finished turns were not read, and which groups are closed.
  function applyStates() {
    for (const id of data.ready || []) responseReadySessions.add(id);
    for (const projectPath of data.collapsed || []) {
      const header = document.getElementById('ph-' + folderId(projectPath));
      if (header) header.classList.add('collapsed');
    }
    refreshSidebar();
    if (data.inject) data.inject();
  }

  // The context chips arrive with ctx-handoff.js's first 1 s tick.
  function chipsShown() {
    return Object.keys(contexts).every((id) => {
      const chip = document.querySelector('.session-item[data-session-id="' + id + '"] .handoff-chip');
      return !chip || chip.textContent !== '';
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    const startedMs = Date.now();
    let applied = false;
    const timer = setInterval(() => {
      const late = Date.now() - startedMs > 8000;
      if (!applied && (document.querySelector('#sidebar-content .project-group') || late)) {
        applied = true;
        if (width) document.getElementById('sidebar').style.width = width + 'px';
        try { applyStates(); } catch (err) { pageError(String((err && err.stack) || err)); }
      }
      if (applied && (chipsShown() || late)) {
        standin.ready = true;
        clearInterval(timer);
      }
    }, 50);
  });
})();
