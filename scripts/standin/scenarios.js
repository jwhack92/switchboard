// The stand-in page's data. Each scenario is
//   { build(nowMs) -> data, expect: [check] }
// data: projects (as get-project-lists replies), active (running ids), order,
// signals ({ id: Signals }, as get-session-signals will reply), and optionally
// ready (finished, not read), collapsed (project paths), contexts
// ({ id: tokens }), owners ({ id: windowId }), schedules, tasks ({ path: reply })
// and inject() for anything else the page needs after boot.
// Check kinds are listed in shoot.js. Every name and path here is invented.
(function () {
  'use strict';

  const MIN = 60000;
  const DAY = 86400000;

  const DIRS = ['C:/work/apps/storefront', 'C:/work/apps/mobile-client', 'C:/work/libs/payments',
    'C:/work/libs/ui-kit', 'C:/work/services/search', 'C:/work/services/sync-worker', 'C:/work/tools/release-bot'];

  const TITLES = [
    'Fix the checkout total rounding', 'Add dark mode to the settings screen', 'Retry failed webhooks with backoff',
    'Upgrade the date picker', 'Index rebuild runs out of memory', 'Write the migration for the new columns',
    'Draft release notes for the next version', 'Flaky login test on Windows', 'Cache the product list',
    'Review the payment provider changes', 'Trim the bundle size', 'Investigate the slow search query',
    'Rename the sync queue', 'Document the deploy steps', 'Handle expired tokens', 'Keyboard navigation in menus',
    'Export the report as CSV', 'Remove the old feature flag',
  ];

  const sid = (n) => ((n * 2654435761) >>> 0).toString(16).padStart(8, '0')
    + '-1111-4111-8111-' + String(n).padStart(12, '0');

  function session(n, projectPath, modifiedMs, extra) {
    const title = TITLES[n % TITLES.length];
    const iso = new Date(modifiedMs).toISOString();
    return Object.assign({
      sessionId: sid(n), summary: title, firstPrompt: title, aiTitle: title, name: null, slug: null,
      projectPath, starred: 0, archived: 0, messageCount: 4 + (n * 37) % 400, modified: iso, created: iso,
    }, extra);
  }

  function signals(nowMs, extra) {
    return Object.assign({
      live: true, busy: false, busySinceMs: null, needsYou: false, exit: null, stop: null, faultId: null,
      spawnedAtMs: nowMs - 120 * MIN, isTerminal: false, priorIds: [], workflows: null, turn: null,
    }, extra);
  }

  const workflow = (started, finished) => ({ count: 1, started, finished, list: [{ id: 'wf-1', started, finished }] });

  function emptyData() {
    return { projects: [], active: [], signals: {}, order: [], ready: [], contexts: {} };
  }

  function project(data, projectPath) {
    let found = data.projects.find(p => p.projectPath === projectPath);
    if (!found) {
      found = { folder: projectPath.replace(/[^a-zA-Z0-9]/g, '-'), projectPath, sessions: [] };
      data.projects.push(found);
      data.order.push(projectPath);
    }
    return found;
  }

  // `perGroup` running sessions in the first folders of DIRS, newest first, so
  // the first row of the sidebar is n = 1 and the last is the highest n.
  function running(data, nowMs, perGroup) {
    let n = 0;
    perGroup.forEach((count, group) => {
      for (let i = 0; i < count; i++) {
        n++;
        const s = session(n, DIRS[group], nowMs - n * 2 * MIN);
        project(data, DIRS[group]).sessions.push(s);
        data.active.push(s.sessionId);
        data.signals[s.sessionId] = signals(nowMs);
        data.contexts[s.sessionId] = 40000 + (n * 67000) % 380000;
      }
    });
    return data.active.slice();
  }

  function busy(data, nowMs, id, minutes, extra) {
    Object.assign(data.signals[id], { busy: true, busySinceMs: nowMs - minutes * MIN }, extra);
  }

  function twelve(nowMs) {
    const data = emptyData();
    const ids = running(data, nowMs, [3, 2, 2, 2, 1, 1, 1]);
    busy(data, nowMs, ids[0], 4);
    busy(data, nowMs, ids[3], 41);
    busy(data, nowMs, ids[5], 12, { workflows: workflow(8, 3) });
    data.signals[ids[7]].needsYou = true;
    data.ready.push(ids[1], ids[9]);
    return data;
  }

  const count = (selector, equals) => ({ check: 'count', selector, equals });
  const RUNNING_ROWS = '#sidebar-content .session-item.has-running-pty';
  const GROUPS = '#sidebar-content > .project-group';

  const scenarios = {
    today: {
      build(nowMs) {
        const data = twelve(nowMs);
        const folders = DIRS.slice();
        for (let i = DIRS.length; i < 40; i++) folders.push(`C:/work/archive/project-${String(i).padStart(2, '0')}`);
        for (let k = 0; k < 300; k++) {
          const folder = folders[k % folders.length];
          const age = (4 + (k % folders.length) * 2) * DAY + Math.floor(k / folders.length) * DAY;
          project(data, folder).sessions.push(session(100 + k, folder, nowMs - age));
        }
        return data;
      },
      expect: [
        { check: 'count', selector: '#sidebar-content .session-item', min: 12 },
        count(RUNNING_ROWS, 12),
        count('#__pageErrors li', 0),
      ],
    },
    'fit-12': {
      build: twelve,
      expect: [count(RUNNING_ROWS, 12), count(GROUPS, 7)],
    },
    'fit-15': {
      build(nowMs) {
        const data = twelve(nowMs);
        for (const [n, dir] of [[13, DIRS[1]], [14, DIRS[4]]]) {
          project(data, dir).sessions.push(session(n, dir, nowMs - 180 * MIN, { starred: 1 }));
        }
        const dead = session(15, DIRS[2], nowMs - 25 * MIN);
        project(data, DIRS[2]).sessions.push(dead);
        data.signals[dead.sessionId] = signals(nowMs, { live: false, exit: { code: 1, signal: 0, atMs: nowMs - 25 * MIN } });
        return data;
      },
      expect: [count(RUNNING_ROWS, 12), count('#sidebar-content .session-pin.pinned', 2)],
    },
    'chips-18': {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [4, 3, 3, 3, 2, 2, 1]);
        data.signals[ids[0]].stop = 'stalled';
        data.signals[ids[ids.length - 1]].needsYou = true;
        busy(data, nowMs, ids[8], 6, { workflows: workflow(8, 3) });
        return data;
      },
      expect: [count(RUNNING_ROWS, 18), count(GROUPS, 7)],
    },
    'collapsed-alarm': {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [2, 2, 1]);
        data.signals[ids[2]].needsYou = true;
        // An exit kept for an id that no project lists.
        data.signals[sid(900)] = signals(nowMs, { live: false, exit: { code: 1, signal: 0, atMs: nowMs - 5 * MIN } });
        data.collapsed = [DIRS[1]];
        return data;
      },
      expect: [count('#sidebar-content .project-header.collapsed', 1),
        count('#sidebar-content .session-item.needs-attention', 1)],
    },
    contexts: {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [2, 2]);
        data.contexts = {};
        [120000, 351000, 412000, 609000].forEach((tokens, i) => { data.contexts[ids[i]] = tokens; });
        return data;
      },
      expect: [count('#sidebar-content .session-item .handoff-chip:not(:empty)', 4)],
    },
    'two-windows': {
      build(nowMs) {
        const data = twelve(nowMs);
        data.owners = {};
        data.active.forEach((id, i) => { data.owners[id] = i % 2 === 0 ? 1 : 2; });
        return data;
      },
      expect: [count(RUNNING_ROWS, 12), count('#sidebar-content .session-item.owned-elsewhere', 6)],
    },
    'closed-recent': {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2]);
        [1, 3, 6, 8, 30].forEach((days, i) => {
          const dir = DIRS[i + 1];
          project(data, dir).sessions.push(session(20 + i, dir, nowMs - days * DAY));
        });
        return data;
      },
      expect: [count(GROUPS, 6)],
    },
    badges: {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2, 2, 1]);
        data.tasks = {
          [DIRS[0]]: { tasks: [{ label: 'watch', run: { running: true, state: 'running' } }], error: null, hasTaskFile: true },
        };
        data.schedules = ['Nightly audit', 'Morning summary'].map((name, i) => (
          { id: i + 1, name, cwd: DIRS[2], projectId: null, trackId: null, enabled: true, prompt: name }));
        return data;
      },
      expect: [count('#sidebar-content .project-task-btn.running', 1),
        count('#sidebar-content .project-schedule-btn.has-schedules', 1)],
    },
  };

  window.STANDIN_SCENARIOS = scenarios;
})();
