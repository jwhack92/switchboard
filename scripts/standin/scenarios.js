// The stand-in page's data. Each scenario is
//   { build(nowMs) -> data, expect: [check] }
// data: projects (as get-project-lists replies), active (running ids), order,
// signals ({ id: Signals }, as get-session-signals will reply), and optionally
// ready (finished, not read), collapsed (project paths), contexts
// ({ id: tokens }), ultracode ([ids]), owners ({ id: windowId }), schedules, messageAll (main's list),
// groups (of folders, as get-folder-groups replies), tree (of the Projects tab),
// tasks ({ path: reply }) and inject() for anything else the page needs after boot.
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

  const TWELVE_COUNTED = '1 needs you · 3 working · 2 finished';

  function twelve(nowMs) {
    const data = emptyData();
    const ids = running(data, nowMs, [3, 2, 2, 2, 1, 1, 1]);
    // Two of one plan: they stay rows of their own.
    for (const s of data.projects[0].sessions.slice(0, 2)) s.slug = 'same-plan';
    busy(data, nowMs, ids[0], 4);
    busy(data, nowMs, ids[3], 41);
    busy(data, nowMs, ids[5], 12, { workflows: workflow(8, 3) });
    data.signals[ids[7]].needsYou = true;
    data.ready.push(ids[1], ids[9]);
    return data;
  }

  const count = (selector, equals) => ({ check: 'count', selector, equals });
  const text = (selector, equals) => ({ check: 'text', selector, equals });
  const visible = (selector, bounds) => ({ check: 'visible', selector, ...bounds });
  const px = (selector, prop, equals) => ({ check: 'px', selector, prop, equals });
  const css = (selector, prop, equals) => ({ check: 'css', selector, prop, equals });
  const after = (code, check) => ({ ...check, before: [{ action: 'inject', code }] });
  /** For what a signal of main changes: it is drawn within a second (drawSoon, sidebar-motion.js). */
  const soonAfter = (code, check) => ({ ...check, before: [{ action: 'inject', code }, { action: 'wait', ms: 1100 }] });
  // In a lower window and scrolled a little: rows on both sides are out of view.
  const MIDDLE = [
    { action: 'inject', code: "document.getElementById('app-container').style.flex = '0 0 500px'; document.getElementById('sidebar-content').scrollTop = 80;" },
    { action: 'wait', ms: 200 },
  ];
  const HOVER = { action: 'hover', selector: '#sidebar' };
  const REREAD = 'refreshSessionSignals(); pollActiveSessions(); loadProjects();';
  const CHANGES = { action: 'inject', code: `
    const d = __standin.data, [first, second] = d.projects[0].sessions;
    for (let i = 1; i <= 20; i++) {
      d.projects[0].sessions.push({ ...first, sessionId: 'new' + i });
      d.signals['new' + i] = { ...d.signals[first.sessionId] };
      d.active.push('new' + i);
    }
    second.archived = 1;
    d.signals['${sid(3)}'].needsYou = true;
    ${REREAD}` };
  const CLEARED = `
    const d = __standin.data, [first] = d.projects[0].sessions;
    d.projects[0].sessions.push({ ...first, sessionId: 'cleared' });
    d.signals.cleared = { ...d.signals[first.sessionId], priorIds: [first.sessionId] };
    delete d.signals[first.sessionId];
    d.active[0] = 'cleared';
    ${REREAD}`;
  /** It ended: main has no signal for it, and its id leaves the running ones a moment later. */
  const ENDS = (n) => `{ const d = __standin.data; delete d.signals['${sid(n)}'];
    __standin.listeners.onSessionSignals.forEach((f) => f('${sid(n)}', null));
    d.active = d.active.filter((id) => id !== '${sid(n)}'); pollActiveSessions(); }`;
  /** Puts what an expression says into the page, for a check no other kind can make. */
  const say = (code) => `document.body.insertAdjacentHTML('beforeend', '<i id="said"></i>'); document.getElementById('said').textContent = ${code};`;
  /** The projects from top to bottom, by the last part of their folder. */
  const ORDER = say("[...document.querySelectorAll('#sidebar-content .project-leaf')].map((el) => el.textContent).join(' ')");
  const NO_ROW_CUT = after(say("[...document.querySelectorAll('#sidebar-content .session-row')].every((row) => row.scrollWidth <= row.clientWidth)"), text('#said', 'true'));
  // A mark in front of a name is there whole, or wrapped out of sight.
  const NO_MARK_CUT = after(say(`[...document.querySelectorAll('#sidebar-content .session-marks > *')].every((mark) => {
    const [a, b] = [mark, mark.parentElement].map((el) => el.getBoundingClientRect());
    return a.right <= b.right + 0.5 || a.top >= b.bottom - 0.5; })`), text('#said', 'true'));
  const rightClick = (n) => `document.querySelector('#si-${sid(n)} .session-summary')
    .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 300 }))`;
  const hoverRow = (n) => [{ action: 'hover', selector: `#si-${sid(n)} .session-summary` }];
  const actionsOf = (n) => `#si-${sid(n)} .session-actions button`;
  const folderKeyOf = (dir) => 'project-' + dir.replace(/[^a-zA-Z0-9-]/g, (c) => '_' + c.charCodeAt(0).toString(16) + '_');    // folderId() of sidebar.js
  const header = (n) => '#ph-' + folderKeyOf(DIRS[n]);
  const folderKey = (n) => header(n).slice('#ph-'.length);
  const SCRATCH_HEADER = '#ph-' + folderKeyOf('C:/work/claude-tmp');
  // The two ways to the menu of the third project's header.
  const MENU_WAYS = [
    [{ action: 'hover', selector: header(2) }, { action: 'inject', code: `document.querySelector('${header(2)} .project-more-btn').click()` }],
    [{ action: 'inject', code: `document.querySelector('${header(2)} .project-name')
      .dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 120, clientY: 300 }))` }],
  ];
  const details = (n) => ({ action: 'inject', code: rightClick(n) + "; [...document.querySelectorAll('.ctx-item')].find((el) => el.textContent === 'Details').click()" });
  // In the menu of a session: Archive is last, and above it is what stops it or takes it off.
  const ENDS_IT = '.ctx-menu > .ctx-item:nth-last-child(2)';
  /** Clicks an item of one of the two menus above the list. */
  const inMenu = (buttonId, label) => `document.getElementById('${buttonId}').click();
    for (const el of document.querySelectorAll('.ctx-item')) if (['More', 'Group and order'].includes(el.querySelector('.ctx-label').textContent)) el._openSub();
    [...document.querySelectorAll('.ctx-item')].find((el) => el.querySelector('.ctx-label').textContent === '${label}').click();`;
  const ASKS = `__standin.data.signals['${sid(31)}'] = { ...__standin.data.signals['${sid(1)}'], needsYou: true }; refreshSessionSignals();`;
  /** In closed-recent: a closed project gets a running session, and the only open one ends. */
  const runs = (n) => `{ const d = __standin.data; d.active.push('${sid(n)}'); d.signals['${sid(n)}'] = { live: true }; } ${REREAD}`;
  const START = runs(22);
  const STOP = `__standin.data.active.length = 0; __standin.data.signals = {}; ${REREAD}`;
  // A drag of the last closed project, held over the first one, and its end somewhere else.
  const DRAGGING = `for (const [type, el] of [['dragstart', '${header(3)}'], ['dragover', '${header(1)}']]) {
    const target = document.querySelector(el);
    target.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientY: target.getBoundingClientRect().top + 3, dataTransfer: new DataTransfer() }));
  }`;
  const DROPPED = `document.querySelector('${header(3)}').dispatchEvent(new DragEvent('dragend', { bubbles: true }));`;
  /** A name is being typed in a row, and the session ends elsewhere. */
  const RENAMING = (n) => `document.querySelector('#si-${sid(n)} .session-summary').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    document.querySelector('.session-rename-input').value = 'half'; ${ENDS(n)}`;
  const press = (key) => `document.querySelector('.session-rename-input').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}' }));`;
  /** Only the names of projects match a search: this one's. */
  const FOUND_BY_NAME = `searchMatchIds = new Set(); searchMatchProjectPaths = new Set(['${DIRS[0]}']); refreshSidebar();`;
  const taskRun = (state) => `__standin.listeners.onTaskStateChanged.forEach((f) => f({ projectPath: '${DIRS[5]}', label: 'watch', state: '${state}', running: ${state === 'running'}, exitCode: 0 }));`;
  /** Opens the Older fold, or closes it. */
  const FOLD = "document.querySelector('.older-fold-head').click();";
  const LOGGING = 'C:/work/libs/logging';
  const CLICK_SHOP = "document.getElementById('fgh-list-shop').click();";
  const FIND_1 = `searchLimit = 200; searchMatchIds = new Set(['${sid(1)}']); refreshSidebar();`;
  const PRESS = (id, key) => `{ const el = document.getElementById('${id}'); el.focus({ focusVisible: true });
    el.dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', altKey: true, bubbles: true, cancelable: true })); }`;
  /** Whatever is done to the groups, with any filter: every session to be seen has one row, every folder one header, and no id is there twice. */
  const ANYTHING = `(async () => {
    let seed = 11;
    const pick = (list) => { seed = (seed * 48271) % 2147483647; return list[seed % list.length]; };
    const paths = __standin.data.projects.map((p) => p.projectPath);
    const wrong = [];
    for (let i = 0; i < 80; i++) {
      const id = pick(FolderGroups.all())?.id;
      await pick([() => FolderGroups.put([pick(paths)], pick([null, { name: 'A' }, { name: 'B' }, { id }])), () => FolderGroups.put([pick(paths)], { name: 'C' }), () => FolderGroups.dissolve(id),
        () => FolderGroups.move(id, { path: pick(paths), after: pick([true, false]) }), () => document.querySelector('#sidebar-content .folder-group-header')?.click()])();
      [showRunningOnly, showTodayOnly] = [pick([true, false, false]), pick([true, false, false])];
      searchLimit = 200;
      searchMatchIds = pick([null, null, new Set(['${sid(1)}', '${sid(8)}', '${sid(30)}', '${sid(31)}'])]);
      refreshSidebar();
      const all = (selector) => [...document.querySelectorAll('#sidebar-content ' + selector)];
      const expect = (what, got, want) => { if (got !== want) wrong.push(i + ': ' + what + ' ' + got + ', not ' + want); };
      const ids = all('[id]').map((el) => el.id);
      expect('ids', new Set(ids).size, ids.length);
      if (!showRunningOnly && !showTodayOnly) {
        expect('rows', all('.session-item:not(.rowless)').length, searchMatchIds ? 4 : 13);
        if (!searchMatchIds) expect('folders', all('.project-group').length, 9);
      }
      expect('empty groups', all('.folder-group-folders:empty').length, 0);
      for (const group of all('.project-group')) expect('its group', group.closest('.folder-group')?.dataset.groupId, FolderGroups.groupOf(group.dataset.projectPath)?.id);
    }
    ${say("wrong.join('; ') || 'ok'")}
  })()`;
  const FOCUS = (id) => `document.getElementById('${id}').focus({ focusVisible: true });`;
  const FOCUSED = say('document.activeElement.id');
  const RUNNING_ROWS = '#sidebar-content .session-item.has-running-pty';
  const GROUPS = '#sidebar-content > .project-group';
  const CLOSED = GROUPS + '.closed';
  const ROWS = '.project-sessions .session-item';

  // Another way to put the list together (list-views.js), and what a check of it needs.
  const BY = (group, order = 'used') => `ListViews.choose({ group: '${group}', order: '${order}' });`;
  const GROUPS_SAID = say("[...document.querySelectorAll('.state-group')].map((el) => el.querySelector('.project-name').textContent + ' ' + el.querySelector('.state-count').textContent).join(', ')");
  const ASKS_NOW = (n) => `__standin.data.signals['${sid(n)}'].needsYou = true; void refreshSessionSignals();`;
  const OPENS = "window.api.openTerminal = async () => ({ ok: true }); window.api.getSessionMeta = async (sessionId) => ({ sessionId, exited: false, ownerWindowId: null });";
  const DRAGS = "window.api.sessionDragStart = async () => ({ ok: true }); window.api.sessionDragEnd = async () => ({ ok: true, noop: true });";
  const ALT = (key, n) => `document.getElementById('si-${sid(n)}').dispatchEvent(new KeyboardEvent('keydown', { key: '${key}', altKey: true, bubbles: true, cancelable: true }));`;
  const IS_ABOVE = (a, b) => say(`document.getElementById('si-${sid(a)}').getBoundingClientRect().top < document.getElementById('si-${sid(b)}').getBoundingClientRect().top ? 'above' : 'below'`);
  const CLOSE_SIDEBAR = "document.getElementById('sidebar-collapse-btn').click();";

  const scenarios = {
    today: {
      build(nowMs) {
        const data = twelve(nowMs);
        const folders = DIRS.slice();
        for (let i = DIRS.length; i < 40; i++) folders.push(`C:/work/archive/project-${String(i).padStart(2, '0')}`);
        for (let k = 0; k < 300; k++) {
          const folder = folders[k % folders.length];
          const age = (4 + (k % folders.length) * 2) * DAY + Math.floor(k / folders.length) * DAY;
          // The last folder has two of one plan.
          project(data, folder).sessions.push(session(100 + k, folder, nowMs - age, k === 39 || k === 79 ? { slug: 'same-plan' } : {}));
        }
        return data;
      },
      expect: [
        count(RUNNING_ROWS, 12),
        text('#older-fold .fold-label', 'Older · 300 sessions in 40 folders'),
        count('#sidebar-content > .project-group .sessions-more-toggle', 0),
        count('#sidebar-content .session-item', 12),
        ...[count('#older-fold .older-folder', 40), count('#older-fold .session-item', 300), count('#older-fold .slug-group', 1)]
          .map((check) => after(FOLD, check)),
        count('#__pageErrors li', 0),
      ],
    },
    'fit-12': {
      build: twelve,
      expect: [
        count(RUNNING_ROWS, 12), count(GROUPS, 7),
        count('#sidebar-content .project-sessions > .slug-group', 0),
        px('#sidebar-content .project-header', 'height', 25),
        { check: 'noScroll' },
        { check: 'metric', name: 'rowPx', min: 26, max: 32 },
        text('.session-pill.long .pill-text', 'working 41m'),
        { ...visible('.session-pill.long .pill-word', { equals: 0 }), at: [185] },
        { ...visible('.session-pill.long .pill-word', { equals: 1 }), at: [340, 444] },
        // The parent folder makes room for the project's own name.
        { ...visible('.project-parent', { equals: 0 }), at: [185] },
        { ...visible('.project-parent', { min: 1 }), at: [340, 444] },
        px('#sidebar-countline', 'height', 22),
        // Two lines above the list: the tabs, and the search with the two menus.
        { check: 'metric', name: 'topBlockPx', max: 72 },
        { check: 'px', selector: '#sidebar-tabs', prop: 'height', max: 30 },
        { check: 'px', selector: '#search-input', prop: 'width', min: 80 },
        after(say("['new-tmp-btn', 'new-menu-btn'].every((id) => document.getElementById(id).getBoundingClientRect().right <= document.getElementById('sidebar').getBoundingClientRect().right)"),
          text('#said', 'true')),
        // The checkboxes combine, so the menu stays open for the next one.
        ...[visible('.ctx-menu', { equals: 1 }), count('#view-menu-btn.active', 1), count('#sidebar-content .session-item', 12)]
          .map((check) => after(inMenu('view-menu-btn', 'Running'), check)),
        after(inMenu('view-menu-btn', 'Running') + inMenu('view-menu-btn', 'Today') + inMenu('view-menu-btn', 'Pinned') + say("document.getElementById('view-menu-btn').title"),
          text('#said', 'View: Pinned, Today')),
        after("document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'G', ctrlKey: true, shiftKey: true }))", visible('#grid-viewer', { equals: 1 })),
        after(inMenu('new-menu-btn', 'New session in a folder…') + "document.querySelector('.ctx-menu .ctx-item').click();", visible('.new-session-popover .popover-option', { equals: 4 })),
        text('#sidebar-countline', TWELVE_COUNTED),
        // No session is pinned, so every row goes; the count does not.
        after('showStarredOnly = true; refreshSidebar();', text('#sidebar-countline', TWELVE_COUNTED)),
        after('showStarredOnly = true; refreshSidebar();', count('#sidebar-content .session-item:not(.rowless)', 0)),
        // Marks only for what applies, and the buttons only under the pointer.
        visible('.session-marks', { equals: 0 }),
        visible('.session-actions button', { equals: 0 }),
        // The tabs and the two buttons after them.
        after(say("document.getElementById('sidebar-collapse-btn').getBoundingClientRect().right <= document.getElementById('sidebar').getBoundingClientRect().right"),
          text('#said', 'true')),
        { check: 'px', selector: `#si-${sid(4)} .session-summary`, prop: 'width', min: 32 },
        // No name pushes an age out of its row.
        NO_ROW_CUT,
        // Ended with /exit.
        soonAfter("sessionStorage.setItem('olderFoldOpen', '1');" + ENDS(3), count('.sessions-older > #si-' + sid(3) + '[data-state=""]', 1)),
        { ...visible(actionsOf(1), { equals: 3 }), before: hoverRow(1), at: [340, 444] },
        { ...visible(actionsOf(1), { equals: 2 }), before: hoverRow(1), at: [185] },
        { ...visible(`#si-${sid(1)} .session-data`, { equals: 0 }), before: hoverRow(1) },
        { ...text(ENDS_IT, 'Stop'),
          before: [...hoverRow(1), { action: 'inject', code: `document.querySelector('#si-${sid(1)} .session-more-btn').click()` }] },
        { ...visible('#sidebar-details-card', { equals: 0 }), before: [...hoverRow(4), { action: 'wait', ms: 600 }] },
        { ...visible('#sidebar-details-card', { equals: 1 }), before: [details(4), ...hoverRow(5), { action: 'wait', ms: 600 }] },
        { ...visible('#sidebar-details-card', { equals: 0 }), before: [details(4), { action: 'click', selector: '#search-input' }] },
        // Only the text box while a name is edited.
        { ...visible(actionsOf(1), { equals: 0 }),
          before: [{ action: 'inject', code: `document.querySelector('#si-${sid(1)} .session-summary').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))` },
            { action: 'hover', selector: `#si-${sid(1)}` }] },
        // The one that asks is still there to be seen and clicked.
        after('showStarredOnly = true; refreshSidebar();', count('#rowless-alarms .session-item.rowless[data-state="attention"]', 1)),
        // Read by hand: the row follows without a render of the list.
        after("clearUnread('" + sid(2) + "');", count('#si-' + sid(2) + '[data-state="idle"]', 1)),
      ],
    },
    // Three folders with old sessions, two of each of one plan. The first folder has more than are shown at first.
    'fit-older': {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [5, 5, 5]);
        for (let i = 0; i < 21; i++) {
          const dir = DIRS[i < 9 ? i % 3 : 0];
          project(data, dir).sessions.push(session(30 + i, dir, nowMs - (10 + i) * DAY, i < 6 ? { slug: 'same-plan' } : {}));
        }
        return data;
      },
      expect: [
        text('.older-fold-head', '▼ Older · 21 sessions in 3 folders'),
        count('.older-folder', 0),
        { check: 'noScroll' },
        ...[
          count('.older-folder', 3), count('.sessions-older > .slug-group', 3),
          text('.older-folder .older-folder-name', 'apps/storefront'),
          text('.older-folder .sessions-more-label', 'show all 15'),
          visible('.sessions-more-label', { equals: 1 }),
          visible('.older-rest', { equals: 0 }),
        ].map((check) => after(FOLD, check)),
        // It opens at once, though the pointer is on it, and is in view.
        { ...count('.older-folder', 3), before: [HOVER, { action: 'inject', code: FOLD }] },
        after(FOLD + say("document.querySelector('.older-folder').getBoundingClientRect().top < innerHeight - 100"), text('#said', 'true')),
        after(FOLD + FOLD, count('.older-folder', 0)),
        after(FOLD + "document.querySelector('.older-folder .sessions-more-toggle').click(); refreshSidebar();", visible('.older-rest', { equals: 5 })),
        after(FOLD + "document.querySelector('.older-folder .sessions-more-toggle').click();" + say("document.querySelector('.older-folder .sessions-more-toggle').innerText.trim()"), text('#said', 'apps/storefront show fewer')),
        // The menu of a folder that has no group of its own.
        after(FOLD + "document.querySelector('.older-folder .sessions-more-toggle').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 300 }))",
          text('.ctx-menu', 'New sessionTasks…New scheduled task…Search in this folderStar: keep at the topGroup…Folder settings…Open folderCopy pathArchive all sessions…')),
        { ...text('.app-dialog-message', 'Archive all 15 older sessions?'), before: [{ action: 'inject', code: FOLD + "document.querySelector('.sessions-older-archive-btn').click()" }] },
        // With a search or a filter on, what matches is in its group.
        after(`searchLimit = 200; searchMatchIds = new Set(['${sid(30)}', '${sid(1)}']); refreshSidebar();`, count('#older-fold', 0)),
        after(`searchLimit = 200; searchMatchIds = new Set(['${sid(30)}', '${sid(1)}']); refreshSidebar();`, count('.project-sessions > .session-item', 2)),
        after(inMenu('view-menu-btn', 'Running'), count('#older-fold', 0)),
        after(FOLD + say('new Set([...document.querySelectorAll("#sidebar-content [id]")].map((el) => el.id)).size === document.querySelectorAll("#sidebar-content [id]").length'),
          text('#said', 'true')),
        // An old one is pinned: it goes to its group. Unpinned it is old again.
        after(`${FOLD} __standin.data.projects[0].sessions.at(-1).starred = 1; loadProjects();`, count(`.project-sessions > #si-${sid(50)}`, 1)),
        soonAfter(ENDS(3), text('.fold-label', 'Older · 22 sessions in 3 folders')),
        // Its row stays while a name is typed in it, and goes once the box is closed.
        ...[['', count(`#si-${sid(3)} .session-rename-input`, 1)],
          ...['Enter', 'Escape'].map((key) => [press(key), count('#si-' + sid(3), 0)])]
          .map(([then, check]) => ({ ...check, before: [{ action: 'inject', code: RENAMING(3) }, { action: 'wait', ms: 300 }, { action: 'inject', code: then || '0' }] })),
        // Under the pointer the fold shows the rows it showed, though one of them starts elsewhere.
        ...[[], [{ action: 'inject', code: runs(36) }, { action: 'wait', ms: 200 }]]
          .map((then) => ({ ...visible('.older-folder:first-child .sessions-older > *', { equals: 9 }), before: [HOVER, { action: 'inject', code: FOLD }, HOVER, ...then] })),
        // A header found by its name alone has nothing to open.
        ...[visible('.project-header .arrow', { equals: 0 }), count('.project-header.collapsed', 0)]
          .map((check) => after(FOUND_BY_NAME + `document.querySelector('${header(0)}').click();`, check)),
        // An old one asks something while the pointer holds the list: it is counted, and the count goes to it.
        ...[[count('.edge-chip', 0), ''], [text('#sidebar-countline', '1 needs you'), ''],
          [visible(`#si-${sid(31)}.jumped`, { equals: 1 }), "document.querySelector('#sidebar-countline [data-part=attention]').click();"]]
          .map(([check, then]) => ({ ...check, before: [HOVER, { action: 'inject', code: ASKS }, { action: 'wait', ms: 200 }, { action: 'inject', code: then || '0' }] })),
        // In the open fold and out of view, its chip draws it and goes there.
        ...[[count('.edge-chip.attention', 1), ''], [visible(`#si-${sid(31)}.jumped`, { equals: 1 }), "document.querySelector('.edge-chip.attention').click();"]]
          .map(([check, then]) => ({ ...check, before: [
            { action: 'inject', code: "document.getElementById('app-container').style.flex = '0 0 400px';" + FOLD }, { action: 'wait', ms: 200 },
            { action: 'inject', code: "document.getElementById('sidebar-content').scrollTop = 0;" }, HOVER,
            { action: 'inject', code: ASKS },
            { action: 'wait', ms: 200 }, { action: 'inject', code: then || '0' }] })),
      ],
    },
    // What comes while the pointer is over the sidebar: the second session was
    // archived, the third asks something, and the first project has twenty new ones.
    held: {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2, 2]);
        return data;
      },
      expect: [
        ...[
          count('#si-new1', 0),
          count(`#si-${sid(2)}.held-gone`, 1),
          count(`#si-${sid(3)}[data-state="attention"]`, 1),
          text('#sidebar-countline', '1 needs you'),
          { check: 'metric', name: 'rowPx', equals: 32 },
        ].map((check) => ({ ...check, before: [HOVER, CHANGES] })),
        ...[
          count('#si-new1', 1),
          count(`#si-${sid(2)}`, 0),
          count('.held-gone', 0),
          { check: 'metric', name: 'rowPx', max: 30 },
        ].map((check) => ({ ...check, before: [HOVER, CHANGES, { action: 'leave' }] })),
        // What was asked for from the sidebar itself does not wait.
        { ...count('#sidebar-content .project-group', 0), before: [HOVER, { action: 'inject', code: inMenu('view-menu-btn', 'Pinned') }] },
        { ...count('#si-new1', 1), before: [HOVER, CHANGES, { action: 'inject', code: inMenu('view-menu-btn', 'Sort the list now') }] },
        // A counted alarm whose row still waits can be gone to.
        { ...count('#si-new1.jumped', 1), before: [HOVER, CHANGES,
          { action: 'inject', code: "__standin.data.signals.new1.needsYou = true; refreshSessionSignals();" }, { action: 'wait', ms: 200 },
          { action: 'inject', code: "document.querySelector('#sidebar-countline [data-part=attention]').click()" }] },
        // A /clear gives the session another id: its row stays where it is.
        ...[count('.session-item.has-running-pty:first-child[id="si-cleared"]', 1), count(`#si-${sid(1)}`, 0)]
          .map((check) => ({ ...check, before: [HOVER, { action: 'inject', code: CLEARED }] })),
      ],
    },
    // A turn that has ended while its workflow goes on, though the title still spins.
    'waiting-wf': {
      build(nowMs) {
        const data = emptyData();
        const turn = (prompt, stop) => ({ promptAtMs: prompt && nowMs - prompt * MIN, stopAtMs: nowMs - stop * MIN, readAtMs: nowMs });
        const add = (id, extra) => {
          project(data, DIRS[0]).sessions.push(session(data.active.length + 1, DIRS[0], nowMs - 3 * MIN, { sessionId: id }));
          data.active.push(id);
          data.signals[id] = signals(nowMs, extra);
        };
        add('w', { busy: true, busySinceMs: nowMs - 50 * MIN, turn: turn(50, 45), workflows: workflow(12, 11) });
        add('r', { busy: true, busySinceMs: nowMs - MIN, turn: turn(1, 5), workflows: workflow(8, 3) });
        add('i', { turn: turn(null, 10) });
        return data;
      },
      expect: [
        text('#sidebar-countline', '2 working'),
        count('#si-w[data-state="running"] .session-pill.workflow', 1),
        text('#si-w .session-pill.workflow .pill-text', '11 of 12 agents'),
        count('#si-r[data-state="running"]', 1),
        count('.session-pill.long', 0),
        // The title event main sends the owner window: the row may take a class
        // from it, and nothing is drawn from that.
        ...[css('#si-w .session-summary', 'animation-name', 'none'), css('#si-w .session-state', 'animation-name', 'none'),
          count('#si-w[data-state="running"]', 1)]
          .map((check) => after("window.__standin.listeners.onCliBusyState.forEach((f) => f('w', true))", check)),
      ],
    },
    // Turns that have ended while the agents they started go on; the last one has only a shell.
    agents: {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [4]);
        const task = (kind, name, minutes, more) => ({ id: name, kind, name, front: false, startedMs: nowMs - minutes * MIN, endMs: null, status: 'running', ...more });
        const ended = (minutes, status = 'done') => ({ endMs: nowMs - minutes * MIN, status });
        const shell = task('shell', 'npm run dev', 190);
        data.signals[ids[0]].work = { agents: 2, more: 0, list: [
          task('agent', 'Read how the totals are rounded and where the tax is added', 12), task('agent', 'Look for other callers', 3), shell,
          task('agent', 'Find the failing test', 14, ended(11)), task('agent', 'Try <b>it</b>', 9, ended(8, 'failed'))] };
        busy(data, nowMs, ids[1], 4, { work: { agents: 12, more: 4, list: [task('agent', 'Check the layout', 2)] } });
        data.signals[ids[2]].work = { agents: 1, more: 0, list: [task('agent', 'Wait', 1)] };
        data.signals[ids[2]].needsYou = true;
        data.signals[ids[3]].work = { agents: 0, more: 0, list: [shell] };
        data.places = { [ids[0]]: { branch: 'fix/checkout-total', detached: false, worktree: true } };
        data.turns = { [ids[0]]: { state: 'done', files: [{}, {}, {}] } };
        data.inject = () => SidebarDetails.open(ids[0], { x: 0, y: 120 });
        return data;
      },
      expect: [
        text('#sidebar-countline', '1 needs you · 2 working'),
        ...[['running', 1], ['running', 2], ['attention', 3], ['idle', 4]].map(([state, n]) => count(`#si-${sid(n)}[data-state="${state}"]`, 1)),
        text(`#si-${sid(1)} .session-pill.agents .pill-text`, '2 agents'),
        // One sign in a row, and a shell is none.
        visible('.session-pill', { equals: 3 }), visible('.session-pill.agents', { equals: 2 }),
        { ...visible('.session-pill.agents .pill-word', { equals: 0 }), at: [185] },
        { ...visible('.session-pill.agents .pill-word', { equals: 2 }), at: [340, 444] },
        NO_ROW_CUT,
        { check: 'px', selector: `#si-${sid(1)} .session-summary`, prop: 'width', min: 32 },
        { ...text('#said', 'fix/checkout-total · in a worktree|3 files in the last turn'), before: [details(1), { action: 'wait', ms: 200 },
          { action: 'inject', code: say("['Branch', 'Changed'].map((label) => [...document.querySelectorAll('#sidebar-details-card span')].find((el) => el.textContent === label).nextSibling.textContent).join('|')") }] },
        count('#sidebar-details-card b', 0),
        count('#__pageErrors li', 0),
      ],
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
      expect: [
        count(RUNNING_ROWS, 12), count('#sidebar-content .session-pin', 2),
        { check: 'metric', name: 'rowPx', min: 26, max: 32 },
        { check: 'noScroll' },
        after(rightClick(1), text(ENDS_IT, 'Stop')),
        after(rightClick(15), text(ENDS_IT, 'Dismiss')),
        { ...visible(`#si-${sid(15)} .session-dismiss-btn`, { equals: 1 }), before: hoverRow(15) },
        // Its exit was kept by main, so main is told.
        { ...text('#told', sid(15)), before: [
          { action: 'inject', code: `document.body.insertAdjacentHTML('beforeend', '<i id="told"></i>');
            window.api.dismissSessionExit = (id) => { document.getElementById('told').textContent = id; };
            document.querySelector('#si-${sid(15)} .session-dismiss-btn').click()` }] },
      ],
    },
    // The second row has every mark, the first none.
    marks: {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [2, 1]);
        Object.assign(data.projects[0].sessions[1], { starred: 1, scheduleId: 1, scheduledAt: new Date(nowMs - 9 * MIN).toISOString() });
        data.schedules = [{ id: 1, name: 'Nightly audit', cwd: DIRS[0], projectId: null, trackId: null, enabled: true, prompt: 'x' }];
        data.owners = { [ids[1]]: 2 };
        data.ultracode = [ids[1]];
        data.inject = () => { speech.toggleMuted(ids[1]); refreshSidebar(); };
        return data;
      },
      expect: [
        visible('.session-pin, .session-mute, .handoff-bolt, .session-schedule-chip, .session-elsewhere', { equals: 5 }),
        NO_MARK_CUT, css('.session-schedule-chip .pane-tag, .session-pin, .session-elsewhere, .handoff-bolt:not(:empty)', 'color', 'rgb(164, 164, 180)'),
        { check: 'px', selector: `#si-${sid(2)} .session-summary`, prop: 'width', min: 32 },
        // What the narrow row leaves out, the card has.
        { ...text('#said', 'Pinned, Muted, Ultracode, Open in another window'),
          before: [details(2), { action: 'wait', ms: 200 }, { action: 'inject', code: say("[...document.querySelectorAll('#sidebar-details-card span')].at(-1).textContent") }] },
        // A mark must not take over the click of the one that was in its place.
        after(`speech.toggleMuted('${sid(2)}'); __standin.data.projects[0].sessions[1].starred = 0; loadProjects().then(() => {
          for (const mark of document.querySelectorAll('#si-${sid(2)} .session-marks > *')) mark.onclick?.({ stopPropagation() {} }); });`, visible('.session-pin, .session-mute', { equals: 0 })),
        visible(`#si-${sid(1)} .session-marks`, { equals: 0 }),
        visible('.session-schedule-chip .mark-label', { equals: 0 }),
        // The names begin at one place, whatever marks their rows have.
        after(say("new Set([...document.querySelectorAll('#sidebar-content .session-summary')].map((el) => Math.round(el.getBoundingClientRect().left))).size"), text('#said', '1')),
      ],
    },
    // What other features say of a session: runs elsewhere, in the background, unread by hand, did not open.
    // A message to all sessions: one has it, two are not ready for it.
    'message-waiting': {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [3]);
        data.signals[ids[0]].needsYou = true;
        const copy = (n, state, reason) => ({ copyId: n + 2, sessionId: ids[n], state, reason });
        data.messageAll = [{ id: 1, text: 'Find a safe stopping point, write your notes, and stop.', atMs: nowMs,
          copies: [copy(0, 'waiting', 'question'), copy(1, 'waiting', 'draft'), copy(2, 'sent', null)] }];
        return data;
      },
      expect: [
        text('#message-all-chip', '\u2709 2 waiting'), visible('#message-all-chip', { equals: 1 }),
        after("document.getElementById('message-all-chip').click();", visible('.message-all-copy', { equals: 3 })),
        after("document.querySelector('.sidebar-tab[data-tab=\"plans\"]').click();", visible('#message-all-chip', { equals: 0 })),
        count('#__pageErrors li', 0),
      ],
    },
    'more-marks': {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [2, 5]);
        busy(data, nowMs, ids[0], 4);
        for (const id of ids.slice(2)) { data.active.splice(data.active.indexOf(id), 1); delete data.signals[id]; }
        data.elsewhere = {
          [ids[2]]: { background: false, state: '' }, [ids[3]]: { background: true, state: 'idle' },
          [ids[4]]: { background: true, state: 'busy' }, [ids[5]]: { background: true, state: 'waiting' },
        };
        data.inject = () => {
          applySessionsElsewhere(data.elsewhere);
          markUnread(ids[0]);
          openSessions.set(ids[6], { closed: true, openFailure: {}, session: {}, terminal: {}, element: document.createElement('div') });
          refreshSidebar();
        };
        return data;
      },
      expect: [
        // All of them stand above the fold.
        count('#sidebar-content > .project-group .session-item', 7),
        NO_ROW_CUT,
        visible('.session-outside', { equals: 4 }), visible('.session-unread', { equals: 1 }), visible('.session-unopened', { equals: 1 }),
        { ...text('#said', 'elsewhere,background,works,asks,failed to start'), at: [340, 444], before: [{ action: 'inject', code: say("[...document.querySelectorAll('#sidebar-content .mark-label')].filter((el) => el.checkVisibility()).map((el) => el.textContent)") }] },
        { ...visible('#sidebar-content .mark-label', { equals: 0 }), at: [185] },
        { check: 'px', selector: `#si-${sid(3)} .session-summary`, prop: 'width', min: 32 },
        { ...text('#said', 'Runs in the background service of Claude Code. It waits for your answer'),
          before: [details(6), { action: 'wait', ms: 200 }, { action: 'inject', code: say("[...document.querySelectorAll('#sidebar-details-card span')].at(-1).textContent") }] },
        after(rightClick(7), text(ENDS_IT, 'Dismiss')),
        count('#__pageErrors li', 0),
      ],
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
      expect: [
        count(RUNNING_ROWS, 18), count(GROUPS, 7),
        NO_ROW_CUT,
        { check: 'metric', name: 'rowPx', equals: 26 },
        // Without the word the sign stands for it, and one of the two is enough.
        { ...visible('.session-pill:is(.error, .attention) .pill-text', { equals: 0 }), at: [185] },
        { ...visible('.session-pill:is(.error, .attention) .pill-sym', { equals: 2 }), at: [185] },
        { ...visible('.session-pill:is(.error, .attention) .pill-sym', { equals: 0 }), at: [340, 444] },
        { ...visible('.session-pill:is(.error, .attention) .pill-text', { equals: 2 }), at: [340, 444] },
        visible('.session-pill.workflow .pill-text', { equals: 1 }),
        count('.edge-chips-top .edge-chip', 0),
        text('.edge-chips-bottom .edge-chip.attention', '1 needs you below'),
        ...[text('.edge-chips-top .edge-chip.error', '1 error above'), text('.edge-chips-bottom .edge-chip.attention', '1 needs you below'),
          px('.edge-chips-top', 'height', 0), px('.edge-chips-bottom', 'height', 0)]
          .map((check) => ({ ...check, at: [185], before: MIDDLE })),
        // A chip takes the list to its row.
        { ...count('.edge-chip.error', 0), at: [185], before: [...MIDDLE, { action: 'inject', code: "document.querySelector('.edge-chip.error').click()" }] },
        after("document.querySelector('.edge-chip.attention').click()", count('.edge-chip.attention', 0)),
      ],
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
      expect: [
        count('#sidebar-content .project-header.collapsed', 1),
        count('#sidebar-content .session-item[data-state="attention"]', 1),
        text('.project-header.collapsed .project-rollup', '◆ 1'),
        { check: 'metric', name: 'rowPx', equals: 32 },
        { check: 'visible', selector: '#sidebar-content .project-rollup', equals: 1 },
        count('#rowless-alarms .session-item.rowless', 1),
        // The jump opens the group that hides the row.
        after("document.querySelector('#sidebar-countline [data-part=attention]').click()", count('#sidebar-content .project-header.collapsed', 0)),
        after("document.querySelector('#sidebar-countline [data-part=attention]').click()",
          { check: 'visible', selector: '#sidebar-content .session-item[data-state="attention"].jumped', equals: 1 }),
      ],
    },
    contexts: {
      build(nowMs) {
        const data = emptyData();
        const ids = running(data, nowMs, [2, 2]);
        data.contexts = {};
        [120000, 351000, 412000, 609000].forEach((tokens, i) => { data.contexts[ids[i]] = tokens; });
        return data;
      },
      expect: [
        count('#sidebar-content .session-item .handoff-chip:not(:empty)', 4),
        // Shown once a handoff is near, and gray: amber is for a session that needs the user.
        visible('#sidebar-content .session-item .handoff-chip', { equals: 3 }),
        css('#sidebar-content .session-item .handoff-chip', 'color', 'rgb(164, 164, 180)'),
      ],
    },
    'two-windows': {
      build(nowMs) {
        const data = twelve(nowMs);
        data.owners = {};
        data.active.forEach((id, i) => { data.owners[id] = i % 2 === 0 ? 1 : 2; });
        // Main's order is not the one get-projects answers in.
        data.order.reverse();
        return data;
      },
      expect: [
        count(RUNNING_ROWS, 12), count('#sidebar-content .session-item.owned-elsewhere', 6),
        NO_MARK_CUT, visible(`#si-${sid(8)} .session-elsewhere`, { equals: 1 }),
        ...['a', 'b'].flatMap((owner) => [
          { ...text('#sidebar-countline', TWELVE_COUNTED), owner },
          { ...after(ORDER, text('#said', 'release-bot sync-worker search ui-kit payments mobile-client storefront')), owner },
        ]),
        // Moved in the other window.
        after('__standin.listeners.onProjectOrder.forEach((f) => f([...__standin.data.order].reverse()));' + ORDER,
          text('#said', 'storefront mobile-client payments ui-kit search sync-worker release-bot')),
        // Dropped on the lower half of a project, above another one, and on itself; the pointer stays over the list.
        ...[[6, 4, 50, 'sync-worker search release-bot ui-kit payments mobile-client storefront'],
          [0, 5, 5, 'release-bot storefront sync-worker search ui-kit payments mobile-client'],
          [6, 0, 110, 'sync-worker search ui-kit payments mobile-client storefront release-bot'],
          [3, 3, 50, 'release-bot sync-worker search ui-kit payments mobile-client storefront'],
        ].map(([from, to, y, equals]) => ({ ...text('#said', equals),
          before: [{ action: 'drag', selector: header(from), to: '#' + folderKey(to), y }, { action: 'wait', ms: 400 }, { action: 'inject', code: ORDER }] })),
      ],
    },
    'closed-recent': {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2]);
        [1, 3, 6, 8, 30].forEach((days, i) => {
          const dir = DIRS[i + 1];
          project(data, dir).sessions.push(session(20 + i, dir, nowMs - days * DAY));
        });
        project(data, 'C:/work/never-used');
        data.tasks = { [DIRS[5]]: { tasks: [{ label: 'watch', run: null }], error: null, hasTaskFile: true } };
        data.schedules = [{ id: 1, name: 'Nightly audit', cwd: DIRS[5], projectId: null, trackId: null, enabled: true, prompt: 'x' }];
        data.projects.push(data.projects.shift());    // the open one is lifted over the closed ones
        data.order = data.projects.map((p) => p.projectPath);
        return data;
      },
      expect: [
        count(GROUPS, 4), count(CLOSED, 3),
        count(`${CLOSED} ~ ${GROUPS}:not(.closed)`, 0),
        px(CLOSED + ' .project-header', 'height', 25), px(CLOSED, 'height', 25),
        count(CLOSED + ' .session-item', 0),
        text('.fold-label', 'Older · 5 sessions in 5 folders'),
        // Its click shows its session under it, though the pointer is over the list, and the next one closes it.
        ...[visible(`#${folderKey(3)} .older-here > #si-${sid(22)}`, { equals: 1 }), count('.older-folder', 0), count(CLOSED, 3), count('.project-header.collapsed', 0),
          text('.fold-label', 'Older · 4 sessions in 4 folders')]
          .map((check) => ({ ...check, before: [{ action: 'click', selector: header(3) }] })),
        { ...count('.older-here', 0), before: [{ action: 'click', selector: header(3) }, { action: 'click', selector: header(3) }] },
        // With the fold open too no session has two rows.
        { ...count(`#si-${sid(22)}`, 1), before: [{ action: 'inject', code: FOLD }, { action: 'click', selector: header(3) }] },
        // Not innerText: a folder out of view is not laid out, and has none.
        after(FOLD + say("[...[...document.querySelectorAll('.older-folder .sessions-more-toggle')].at(-1).children].map((el) => el.textContent).join(' ')"), text('#said', 'work/never-used no sessions')),
        { ...visible(header(3) + ' button', { equals: 2 }), before: [{ action: 'hover', selector: header(3) }] },
        // A folder that stands only in the fold has the same badges and buttons there, and "+" starts a session in it.
        after(FOLD, visible(`#older-${folderKey(5)} .project-schedule-btn`, { equals: 1 })),
        after(FOLD, visible('.older-folder :is(.project-new-btn, .project-task-btn)', { equals: 0 })),
        ...[[visible(`#older-${folderKey(5)} :is(.project-new-btn, .project-more-btn)`, { equals: 2 }), ''],
          [visible('.new-session-popover', { equals: 1 }), `document.querySelector('#older-${folderKey(5)} .project-new-btn').click();`],
          [count('.sessions-more-toggle.expanded', 0), `document.querySelector('#older-${folderKey(5)} .project-new-btn').click();`]]
          .map(([check, then]) => ({ ...check, before: [{ action: 'inject', code: FOLD }, { action: 'hover', selector: '#older-' + folderKey(5) }, { action: 'inject', code: then || '0' }] })),
        // While a task runs in it, its header is there to show it.
        after(taskRun('running'), visible(`${CLOSED} ${header(5)} .project-task-btn.running`, { equals: 1 })),
        after(taskRun('running') + taskRun('exited'), count(CLOSED, 3)),
        // It starts elsewhere under the pointer: a click on its header opens the group, and not the fold.
        ...[count(CLOSED, 2), count('.older-folder', 0)]
          .map((check) => ({ ...check, before: [{ action: 'hover', selector: header(3) }, { action: 'inject', code: START }, { action: 'wait', ms: 200 }, { action: 'click', selector: header(3) }] })),
        // A search takes the dragged project off the page, and no dragend comes.
        { ...text('#said', 'false'), before: [{ action: 'inject', code: DRAGGING + `searchMatchIds = new Set(['${sid(1)}']); refreshSidebar();` }, { action: 'leave' }, { action: 'inject', code: say('SidebarMotion.isHeld()') }] },
        // Its new session shows, though the group was closed by hand before.
        { ...visible(`${header(0)} + .project-sessions .session-item`, { equals: 1 }), before: [
          { action: 'inject', code: `document.querySelector('${header(0)}').click();` + STOP }, { action: 'wait', ms: 300 },
          { action: 'inject', code: runs(1) }] },
        // What opens or closes a group waits for the pointer to leave.
        ...[[START, 2, 3], [STOP, 4, 0]].flatMap(([change, closed, rows]) => {
          const steps = [HOVER, { action: 'inject', code: change }, { action: 'wait', ms: 200 }];
          return [[count(CLOSED, 3), steps], [visible(ROWS, { equals: 2 }), steps],
            [count(CLOSED, closed), [...steps, { action: 'leave' }]], [visible(ROWS, { equals: rows }), [...steps, { action: 'leave' }]]];
        }).map(([check, before]) => ({ ...check, before })),
        // A closed project is moved among the closed ones only.
        ...[[3, 1, 5, 'storefront ui-kit mobile-client payments'], [3, 0, 5, 'storefront mobile-client payments ui-kit']].map(([from, to, y, equals]) => (
          { ...text('#said', equals), before: [{ action: 'drag', selector: header(from), to: '#' + folderKey(to), y }, { action: 'wait', ms: 400 }, { action: 'inject', code: ORDER }] })),
        // The list waits for the end of a drag, wherever the pointer is, and shows where the project would go.
        ...[[count(CLOSED, 3), ''], [count(`#${folderKey(1)}.drop-before`, 1), ''], [count(CLOSED, 2), DROPPED], [count('.drop-before, .project-group.dragging', 0), DROPPED]]
          .map(([check, then]) => ({ ...check, before: [{ action: 'inject', code: DRAGGING + START }, { action: 'wait', ms: 200 }, { action: 'inject', code: then || '0' }] })),
        // With a filter on, a group with a hit is open however old it is.
        after(`searchLimit = 200; searchMatchIds = new Set(['${sid(24)}']); refreshSidebar();`, count(GROUPS + ':not(.closed)', 1)),
      ],
    },
    // A Scratch session is started while one project is closed.
    scratch: {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2, 1]);
        data.collapsed = [DIRS[1]];
        return data;
      },
      expect: [
        ...[
          text(`${SCRATCH_HEADER} .project-name`, 'Scratch'),
          visible(`${SCRATCH_HEADER} + .project-sessions .session-item.active`, { equals: 1 }),
          visible('.terminal-container', { equals: 1 }),
          count(`#sidebar-content > .project-group ~ .project-group > ${SCRATCH_HEADER}`, 1),
          count(`.project-group:has(> ${SCRATCH_HEADER}) ~ .project-group`, 0),
          count('.sidebar-tab.active[data-tab="sessions"]', 1),
          count(`${header(1)}.collapsed`, 1),
        ].map((check) => after('window.api.openTerminal = async () => ({ ok: true }); void startScratchSession();', check)),
        // Its header can be dragged at once, before main has been told of the folder, and be dropped on.
        ...[[SCRATCH_HEADER, '#' + folderKey(0), 5, 'Scratch storefront mobile-client'], [header(0), SCRATCH_HEADER, 5, 'mobile-client storefront Scratch']].map(([from, to, y, equals]) => (
          { ...text('#said', equals), before: [{ action: 'inject', code: 'window.api.openTerminal = async () => ({ ok: true }); void startScratchSession();' }, { action: 'wait', ms: 300 },
            { action: 'drag', selector: from, to, y }, { action: 'wait', ms: 400 }, { action: 'inject', code: ORDER }] })),
        // The other ways to start something there.
        ...["document.getElementById('new-tmp-btn').click();",
          "document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyT', ctrlKey: true, shiftKey: true }));",
          inMenu('new-menu-btn', 'New terminal')].map((start) => after('window.api.openTerminal = async () => ({ ok: true }); ' + start,
          visible(`${SCRATCH_HEADER} + .project-sessions .session-item.active`, { equals: 1 }))),
        ...[count(SCRATCH_HEADER, 0), visible('.app-dialog', { equals: 1 })]
          .map((check) => after("window.api.ensureScratchFolder = async () => ({ ok: false, error: 'EEXIST: file already exists' }); void startScratchSession();", check)),
      ],
    },
    // Twenty sessions in twelve folders, in every state, for the other ways to put the list together.
    views: {
      build(nowMs) {
        const data = emptyData();
        const folders = [...DIRS, 'C:/work/docs/handbook', 'C:/work/infra/deploy', 'C:/work/sites/handbook', 'C:/work/apps/kiosk', 'C:/work/libs/logging'];
        for (let n = 1; n <= 20; n++) {
          const dir = folders[(n * 5) % 12];
          const s = session(n, dir, nowMs - n * 3 * MIN);
          project(data, dir).sessions.push(s);
          data.active.push(s.sessionId);
          data.signals[s.sessionId] = signals(nowMs);
          data.contexts[s.sessionId] = 40000 + (n * 67000) % 380000;
        }
        for (const n of [2, 9]) data.signals[sid(n)].needsYou = true;
        for (const [n, minutes] of [[1, 3], [6, 44], [13, 8], [17, 1]]) busy(data, nowMs, sid(n), minutes);
        Object.assign(data.signals[sid(20)], { live: false, exit: { code: 1, signal: 0 } });
        data.active.pop();
        delete data.contexts[sid(20)];
        data.signals[sid(5)].aside = { untilMs: null, sinceMs: nowMs, error: '' };
        data.ready.push(sid(3), sid(11));
        for (let k = 0; k < 30; k++) project(data, folders[k % 12]).sessions.push(session(100 + k, folders[k % 12], nowMs - (4 + k) * DAY, k === 7 ? { starred: 1 } : {}));
        return data;
      },
      expect: [
        // By folder as ever, and no row names its folder.
        count('#sidebar-content .session-folder', 0),
        ...[
          text('#said', 'Needs you 3, Working 4, Finished, not read yet 2, Idle 10, Set aside 1, Not running 1'),
          count('#sidebar-content .session-item:not(.rowless) .session-folder', 21),
          text(`#si-${sid(8)} .session-folder`, 'search'),
          text('.fold-label', 'Older · 29 sessions in 12 folders'),
        ].map((check) => after(BY('state') + GROUPS_SAID, check)),
        ...['state', 'none'].map((group) => ({ ...NO_ROW_CUT, before: [{ action: 'inject', code: BY(group) }, ...NO_ROW_CUT.before] })),
        // Two folders end in the same word, so their rows say more.
        after(BY('state') + say("[...new Set([...document.querySelectorAll('.session-folder')].map((el) => el.textContent).filter((t) => t.includes('handbook')))].sort().join()"),
          text('#said', 'docs/handbook,sites/handbook')),
        ...[count('#sidebar-content > .project-group', 0), count('#list-all > .session-item', 21), text('#list-all .session-summary', TITLES[1])]
          .map((check) => after(BY('none'), check)),
        ...[['none', '#list-all .session-summary', 'Add dark mode to the settings screen'], ['folder', '.project-header .project-name', 'apps/kiosk']]
          .map(([group, selector, first]) => after(BY(group, 'name'), text(selector, first))),
        // A filter and a search leave out the same as by folder.
        after(BY('state') + 'showRunningOnly = true; refreshSidebar();' + GROUPS_SAID, text('#said', 'Needs you 2, Working 4, Finished, not read yet 2, Idle 10, Set aside 1')),
        after(BY('state') + `searchLimit = 200; searchMatchIds = new Set(['${sid(100)}', '${sid(1)}']); refreshSidebar();` + GROUPS_SAID, text('#said', 'Working 1, Not running 1')),
        // Folded, it stays folded over a redraw, over another grouping, and says what it hides.
        ...[count('.project-header.collapsed', 1), visible('#list-calls .project-rollup', { equals: 1 })]
          .map((check) => after(BY('state') + "document.getElementById('ph-list-calls').click();" + BY('none') + BY('state'), check)),
        after(BY('state') + "document.getElementById('ph-list-calls').click(); document.querySelector('#sidebar-countline [data-part=attention]').click();", count('.project-header.collapsed', 0)),
        // Also when it goes right after the click, and comes back.
        after(BY('state') + "document.getElementById('ph-list-aside').click(); { const s = sessionSignals.get('" + sid(5) + "'), { aside } = s; s.aside = null; refreshSidebar(); s.aside = aside; refreshSidebar(); }", count('#ph-list-aside.collapsed', 1)),
        // A question that comes: at once, but not while the pointer is on the list, and not for the one on screen.
        after(BY('state') + ASKS_NOW(4), count(`#list-calls #si-${sid(4)}`, 1)),
        ...[[[], 'quiet'], [[{ action: 'leave' }], 'calls']].map(([then, group]) => (
          { ...count(`#list-${group} #si-${sid(4)}[data-state="attention"]`, 1), before: [{ action: 'inject', code: BY('state') }, HOVER, { action: 'inject', code: ASKS_NOW(4) }, { action: 'wait', ms: 200 }, ...then] })),
        ...[['', 'quiet'], [`void openSession(sessionMap.get('${sid(7)}'));`, 'calls']].map(([then, group]) => (
          { ...count(`#list-${group} #si-${sid(4)}[data-state="attention"]`, 1), before: [
            { action: 'inject', code: OPENS + BY('state') + `void openSession(sessionMap.get('${sid(4)}'));` }, { action: 'wait', ms: 200 },
            { action: 'inject', code: ASKS_NOW(4) }, { action: 'wait', ms: 200 }, { action: 'inject', code: then || '0' }] })),
        // A pinned one that is opened runs, and is not under "Not running" any more.
        { ...count(`#list-closed .session-item`, 0), before: [{ action: 'inject', code: OPENS + BY('state') + `void openSession(sessionMap.get('${sid(107)}'));` }, { action: 'wait', ms: 200 },
          { action: 'inject', code: `__standin.data.active.push('${sid(107)}'); __standin.data.signals['${sid(107)}'] = { ...__standin.data.signals['${sid(4)}'] }; ${REREAD}` }] },
        // When a window before this one is closed, this one has its number, and its choice goes there.
        { ...text('#said', 'state'), before: [{ action: 'inject', code: `localStorage.setItem('listView.0', '{"group":"none","order":"name"}'); ListViews.knowWindow(1, [{ id: 0 }, { id: 1 }]); ${BY('state')} __standin.listeners.onWindowsChanged.forEach((f) => f([{ id: 1 }]));` },
          { action: 'wait', ms: 2200 }, { action: 'inject', code: say("JSON.parse(localStorage.getItem('listView.0')).group") }] },
        // By hand it begins with what is on screen; a row is dragged, or moved with the keys, inside its group.
        ...[[[], 'below'], [[{ action: 'inject', code: ALT('ArrowUp', 13) }, { action: 'wait', ms: 300 }], 'above']].map(([then, equals]) => (
          { ...text('#said', equals), before: [{ action: 'inject', code: BY('state') + BY('state', 'hand') }, { action: 'wait', ms: 200 }, ...then, { action: 'inject', code: IS_ABOVE(13, 6) }] })),
        ...[['state', 17, 1, 'above'], ['none', 17, 2, 'above'], ['state', 17, 2, 'below']].map(([group, from, to, equals]) => (
          { ...text('#said', equals), before: [{ action: 'inject', code: DRAGS + BY(group) + BY(group, 'hand') }, { action: 'hover', selector: `#si-${sid(from)}` },
            { action: 'drag', selector: `#si-${sid(from)} .session-drag-handle`, to: `#si-${sid(to)}`, y: 4 }, { action: 'wait', ms: 300 }, { action: 'inject', code: IS_ABOVE(from, to) }] })),
        // After a drag the pointer is still on the list, and holds it as before.
        { ...count(`#list-quiet #si-${sid(4)}[data-state="attention"]`, 1), before: [{ action: 'inject', code: DRAGS + BY('state') + BY('state', 'hand') }, { action: 'hover', selector: `#si-${sid(17)}` },
          { action: 'drag', selector: `#si-${sid(17)} .session-drag-handle`, to: `#si-${sid(1)}`, y: 4 }, { action: 'wait', ms: 300 }, { action: 'inject', code: ASKS_NOW(4) }] },
        // One that is cleared stays where it was, also after a restart, when no signal knows its old id.
        after(BY('none') + BY('none', 'hand') + `const old = '${sid(9)}'; __standin.listeners.onSessionForked.forEach((f) => f(old, 'cleared', 'clear', {}));`
          + say("(() => { const ids = JSON.parse(localStorage.getItem('sessionHandOrder')); return String(ids.indexOf('cleared') > 0 && ids.indexOf('cleared') + 1 === ids.indexOf(old)); })()"), text('#said', 'true')),
        // With more ids than are kept, the last one in the list stays the last.
        after(`localStorage.setItem('sessionHandOrder', JSON.stringify([...Array.from({ length: 2999 }, (_, i) => 'gone' + i), '${sid(6)}']));` + BY('none') + BY('none', 'hand') + 'refreshSidebar();'
          + say("document.querySelector('#list-all .session-item:last-child').id + ' of ' + JSON.parse(localStorage.getItem('sessionHandOrder')).length"), text('#said', `si-${sid(6)} of 3000`)),
        // What another window has moved and this one was not told yet stays.
        after(BY('none') + BY('none', 'hand') + `const ids = JSON.parse(localStorage.getItem('sessionHandOrder')); const last = ids.pop(); localStorage.setItem('sessionHandOrder', JSON.stringify([last, ...ids]));`
          + ALT('ArrowUp', 6) + say("String(document.querySelector('#list-all .session-item').dataset.sessionId === last && JSON.parse(localStorage.getItem('sessionHandOrder'))[0] === last)"), text('#said', 'true')),
        // The arrow keys go from the rows of one group to the head of the next.
        after(BY('state') + `document.getElementById('si-${sid(1)}').parentElement.lastElementChild.focus(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));` + say('document.activeElement.id'),
          text('#said', 'ph-list-unread')),
        // The closed sidebar: every open session, in the order of the list.
        ...[visible('.strip-session', { equals: 20 }), px('#sidebar', 'width', 40), visible('.strip-new', { equals: 1 }),
          count('.strip-session[data-state="attention"]', 2), count('.strip-session[data-state="error"]', 1), count('.strip-session[tabindex="0"]', 1)]
          .map((check) => after(CLOSE_SIDEBAR, check)),
        ...[[BY('state'), say("[...document.querySelectorAll('.strip-session')].map((el) => el.dataset.state).slice(0, 7).join()"), text('#said', 'attention,attention,error,running,long,running,running')],
          [OPENS, `document.querySelector('.strip-session[data-session-id="${sid(8)}"]').click();`, count(`.strip-session.active[data-session-id="${sid(8)}"]`, 1)]]
          .map(([first, then, check]) => ({ ...check, before: [{ action: 'inject', code: first + CLOSE_SIDEBAR }, { action: 'wait', ms: 100 }, { action: 'inject', code: then }] })),
        // In a low window an edge says that there are more behind it, and that one of them calls.
        ...[[BY('state'), 'more', ''], [BY('none'), 'error', ''], [BY('none') + `delete __standin.data.signals['${sid(20)}'];` + ASKS_NOW(17), 'attention', ''],
          [BY('state') + "document.querySelector('.strip-sessions').scrollTop = 1e4;", '', 'error']].map(([then, below, above]) => (
          { ...count(`.strip-sessions[data-below="${below}"][data-above="${above}"]`, 1),
            before: [{ action: 'inject', code: `document.getElementById('app-container').style.flex = '0 0 320px'; ${CLOSE_SIDEBAR}` }, { action: 'wait', ms: 200 }, { action: 'inject', code: then }] })),
        // One that ends under the pointer goes when the pointer leaves.
        ...[[[], 20], [[{ action: 'leave' }], 19]].map(([then, equals]) => (
          { ...count('.strip-session', equals), before: [{ action: 'leave' }, { action: 'inject', code: CLOSE_SIDEBAR }, { action: 'hover', selector: `.strip-session[data-session-id="${sid(4)}"]` },
            { action: 'inject', code: ENDS(7) }, { action: 'wait', ms: 200 }, ...then] })),
        ...[px('#sidebar', 'width', 42), visible('#sidebar-strip', { equals: 0 }), visible('#sidebar-expand-btn', { equals: 1 })]
          .map((check) => after(CLOSE_SIDEBAR + '__standin.listeners.onSettingsChanged[0]({ sidebarStrip: false });', check)),
      ],
    },
    // Two groups among other folders: one with a worktree, one whose second folder has nothing open.
    groups: {
      build(nowMs) {
        const data = twelve(nowMs);
        const tree = DIRS[0] + '/.claude/worktrees/fix-1';
        project(data, tree).sessions.push(session(30, tree, nowMs - 5 * MIN));
        data.active.push(sid(30));
        data.signals[sid(30)] = signals(nowMs);
        project(data, LOGGING).sessions.push(session(31, LOGGING, nowMs - 2 * DAY));
        project(data, 'C:/work/docs').sessions.push(session(32, 'C:/work/docs', nowMs - 3 * DAY));
        data.order = [DIRS[1], DIRS[0], DIRS[4], tree, DIRS[2], LOGGING, DIRS[3], DIRS[5], DIRS[6], 'C:/work/docs'];
        data.groups = [{ id: 'shop', name: 'Shop', folders: [DIRS[0], DIRS[4]], folded: false }, { id: 'libs', name: 'Libraries', folders: [DIRS[2], LOGGING], folded: false }];
        const inTree = (n, name, root, own) => ({ id: 'p' + n, name, root, status: 'active', folders: [], tracks: [], sessions: own, lastActivity: new Date(nowMs - n * DAY).toISOString() });
        data.tree = { projects: [inTree(1, 'storefront', DIRS[0], data.projects[0].sessions), inTree(2, 'release-bot', DIRS[6], []), inTree(3, 'search', DIRS[4], [])] };
        return data;
      },
      expect: [
        // Each folder once, those of a group under its name, the closed one with the open one.
        ...[count('#sidebar-content > .folder-group', 2), count('#sidebar-content .project-group', 9), text('#fgl-list-shop > .project-group .worktree-name', 'fix-1')],
        after(ORDER, text('#said', 'mobile-client storefront search payments logging ui-kit sync-worker release-bot docs')),
        text('#fgh-list-shop .folder-group-counts', '5 running'), text('#fgh-list-libs .folder-group-counts', '2 running'),
        ...[NO_ROW_CUT, after(say("document.getElementById('fgh-list-shop').getAttribute('aria-label') + ' ' + document.querySelector('#fgl-list-shop .session-item').getAttribute('aria-level')"),
          text('#said', 'Group Shop, 2 folders, 5 running 3'))],
        ...[
        // Folded, it says what waits in it, stays so over a redraw, and a jump opens it.
        ...[[visible('#fgl-list-shop .session-item', { equals: 0 }), ''], [text('#fgh-list-shop .folder-group-counts', '◆ 14 running'), ''], [count('#fgh-list-shop.collapsed', 1), 'refreshSidebar();'],
          [text('#said', 'true'), say('FolderGroups.byId("shop").folded')],
          [count('.folder-group-header.collapsed', 0), "document.querySelector('#sidebar-countline [data-part=attention]').click();".repeat(2)],
        ].map(([check, then]) => ({ ...check, before: [{ action: 'click', selector: '#fgh-list-shop .folder-group-name' },
          { action: 'inject', code: `__standin.data.signals['${sid(2)}'].needsYou = true; void refreshSessionSignals();` }, { action: 'wait', ms: 200 }, { action: 'inject', code: then || '0' }] })),
        // What a search finds is seen in a folded group as well, and closed by hand it is so until the search is over.
        ...[[FIND_1, 1], [FIND_1 + CLICK_SHOP, 0], [FIND_1 + CLICK_SHOP + CLICK_SHOP + 'searchMatchIds = null; refreshSidebar();', 0]]
          .map(([then, equals]) => ({ ...visible(`#si-${sid(1)}`, { equals }), before: [{ action: 'inject', code: CLICK_SHOP + then }] })),
        after('showRunningOnly = true; refreshSidebar();' + ORDER, text('#said', 'mobile-client storefront search payments ui-kit sync-worker release-bot')),
        // On the middle of the header of a folder in a group: into it. On an edge: beside it, and in its group. Beside one of no group: out of it.
        ...[
          [1, header(4), 12, 'storefront search mobile-client payments logging ui-kit sync-worker release-bot docs', 'Shop'],
          [1, header(4), 2, 'storefront mobile-client search payments logging ui-kit sync-worker release-bot docs', 'Shop'],
          [0, header(6), 2, 'mobile-client search payments logging ui-kit sync-worker storefront release-bot docs', 'none'],
          [6, '#fgh-list-libs', 12, 'mobile-client storefront search payments release-bot logging ui-kit sync-worker docs', 'Libraries'],
          [6, '#fgh-list-libs', 2, 'mobile-client storefront search release-bot payments logging ui-kit sync-worker docs', 'none'],
          [4, header(0), 2, 'mobile-client search storefront payments logging ui-kit sync-worker release-bot docs', 'Shop'],
        ].map(([from, to, y, order, group]) => ({ ...text('#said', `${order} | ${group}`), before: [{ action: 'drag', selector: header(from), to, y }, { action: 'wait', ms: 300 },
          { action: 'inject', code: ORDER + `document.getElementById('said').append(' | ' + (FolderGroups.nameOf('${DIRS[from]}') || 'none'));` }] })),
        // A group moves with all that is in it, by dragging and with the keys, past a folder and past another group.
        ...[
          [{ action: 'drag', selector: '#fgh-list-libs', to: header(1), y: 2 }, 'payments logging mobile-client storefront search ui-kit sync-worker release-bot docs'],
          ...[['fgh-list-shop', 'ArrowDown', 'mobile-client payments logging storefront search ui-kit sync-worker release-bot docs'],
            ['fgh-list-shop', 'ArrowUp', 'storefront search mobile-client payments logging ui-kit sync-worker release-bot docs'],
            ['ph-' + folderKey(3), 'ArrowUp', 'mobile-client storefront search ui-kit payments logging sync-worker release-bot docs'],
            ['ph-' + folderKey(4), 'ArrowUp', 'mobile-client search storefront payments logging ui-kit sync-worker release-bot docs'],
            // The last one of its group stays in it.
            ['ph-' + folderKey(4), 'ArrowDown', 'mobile-client storefront search payments logging ui-kit sync-worker release-bot docs'],
          ].map(([id, key, order]) => [{ action: 'inject', code: PRESS(id, key) }, order]),
        ].map(([step, equals]) => ({ ...text('#said', equals), before: [step, { action: 'wait', ms: 300 }, { action: 'inject', code: ORDER }] })),
        // The keyboard goes with it.
        { ...text('#said', 'fgh-list-shop'), before: [{ action: 'inject', code: PRESS('fgh-list-shop', 'ArrowDown') }, { action: 'wait', ms: 300 }, { action: 'inject', code: say('document.activeElement.id') }] },
        // Put into a group that is folded, the keyboard is on the header it went under.
        { ...text('#said', 'fgh-list-shop'), before: [{ action: 'inject', code: CLICK_SHOP + FOCUS('ph-' + folderKey(1)) + `void FolderGroups.put(['${DIRS[1]}'], { id: 'shop' });` }, { action: 'wait', ms: 300 }, { action: 'inject', code: FOCUSED }] },
        // In the Projects tab it stays with what moved, and after dissolving goes to what stands there now.
        ...[['proj-p2', `void FolderGroups.put(['${DIRS[6]}'], { id: 'shop' });`, 'proj-p2'], ['fgh-projects-shop', "void FolderGroups.dissolve('shop');", 'proj-p1']]
          .map(([id, then, equals]) => ({ ...text('#said', equals), before: [{ action: 'inject', code: `document.querySelector('[data-tab=projects]').click(); ${FOCUS(id)} ${then}` }, { action: 'wait', ms: 300 }, { action: 'inject', code: FOCUSED }] })),
        // A name from right to left that is too long is cut at its end, which is on the left.
        { ...css('#fgh-list-shop .folder-group-name', 'direction', 'rtl'), before: [{ action: 'inject', code: "void FolderGroups.rename('shop', '\u05D7\u05E0\u05D5\u05EA');" }, { action: 'wait', ms: 200 }] },
        // One folder on another asks for the name of their group, and without one nothing happens.
        ...[['', 'h3', 'Group apps/mobile-client and release-bot'],
          ["document.querySelector('.ws-prompt input').value = 'Phones'; document.querySelector('.ws-prompt .add-project-add-btn').click();", '#sidebar-content .folder-group-name', 'Phones'],
          ["document.querySelector('.ws-prompt .add-project-cancel-btn').click();", '#sidebar-content .folder-group-name', 'Shop'],
        ].map(([then, selector, equals]) => ({ ...text(selector, equals), before: [{ action: 'drag', selector: header(6), to: header(1), y: 12 }, { action: 'wait', ms: 300 }, { action: 'inject', code: then || '0' }] })),
        // The box of a folder, and of a worktree: it is about the repository.
        ...[[1, 'Group of apps/mobile-clientLibraries2 foldersShop2 foldersNew groupMake itCancel'], [4, 'Group of searchLibraries2 foldersShopit is in hereNew groupMake itTake it out of ShopCancel']]
          .map(([n, equals]) => after(`FolderGroupsView.choose('${DIRS[n]}');`, text('.folder-group-dialog', equals))),
        ...[["document.querySelector('.folder-group-choice').click();", 'Libraries'], ["document.querySelector('.folder-group-out').click();", ''],
          ["{ const input = document.getElementById('folder-group-new'); input.value = 'Site'; input.dispatchEvent(new Event('input')); document.querySelector('.folder-group-add').click(); }", 'Site'],
        ].map(([then, equals]) => ({ ...text('#said', equals), before: [{ action: 'inject', code: `FolderGroupsView.choose('${DIRS[0]}/.claude/worktrees/fix-1'); ${then}` }, { action: 'wait', ms: 200 },
          { action: 'inject', code: say(`FolderGroups.nameOf('${DIRS[0]}/.claude/worktrees/fix-1')`) }] })),
        // Dissolved with nothing asked, the folders stay where they are, and Undo.
        ...[['', 1], ["document.querySelector('#status-bar-note button').click();", 2]].map(([then, groups]) => (
          { ...text('#said', `mobile-client storefront search payments logging ui-kit sync-worker release-bot docs | ${groups}`), before: [
            { action: 'inject', code: "document.querySelector('#fgh-list-shop .project-more-btn').click(); [...document.querySelectorAll('.ctx-item')].at(-1).click();" }, { action: 'wait', ms: 200 },
            { action: 'inject', code: then || '0' }, { action: 'wait', ms: 200 },
            { action: 'inject', code: ORDER + "document.getElementById('said').append(' | ' + document.querySelectorAll('#sidebar-content .folder-group').length);" }] })),
        // Another window changes them under the pointer: what is on screen waits until it leaves, and nothing is there twice.
        ...[[[], '2 true'], [[{ action: 'leave' }], '1 true']].map(([then, equals]) => ({ ...text('#said', equals), before: [HOVER, { action: 'inject', code: "void window.api.changeFolderGroups({ type: 'dissolve', id: 'shop' });" }, { action: 'wait', ms: 200 }, ...then,
          { action: 'wait', ms: 300 }, { action: 'inject', code: say("document.querySelectorAll('#sidebar-content .folder-group').length + ' ' + (new Set([...document.querySelectorAll('#sidebar-content [id]')].map((el) => el.id)).size === document.querySelectorAll('#sidebar-content [id]').length)") }] })),
        { ...text('#said', 'ok'), before: [{ action: 'inject', code: ANYTHING }, { action: 'wait', ms: 200 }] },
        // With the other views: by name a group stands at its own name, and one moved then makes the order by hand.
        after(BY('folder', 'name') + ORDER, text('#said', 'mobile-client payments logging ui-kit release-bot sync-worker search storefront docs')),
        ...['mobile-client payments logging ui-kit storefront search sync-worker release-bot docs', 'hand'].map((equals, i) => ({ ...text('#said', equals), before: [
          { action: 'inject', code: BY('folder', 'name') + PRESS('fgh-list-shop', 'ArrowUp') }, { action: 'wait', ms: 300 }, { action: 'inject', code: i ? say('ListViews.now().order') : ORDER }] })),
        // By state and by nothing there are none, and by folder they are there again, folded as they were.
        ...['state', 'none'].map((group) => after(CLICK_SHOP + BY(group), count('#sidebar-content :is(.folder-group, .folder-group-folders)', 0))),
        ...[count('#sidebar-content > .folder-group', 2), count('#fgh-list-shop.collapsed', 1), count('#sidebar-content .folder-group-header.collapsed', 1), count('#sidebar-content .project-group', 9)]
          .map((check) => after(CLICK_SHOP + BY('state') + BY('none') + BY('folder'), check)),
        // What another window does to a group is known here, though no group is shown.
        after(BY('state') + "void window.api.changeFolderGroups({ type: 'dissolve', id: 'shop' }).then(() => " + 'ListViews.choose({ group: "folder" }));', count('#sidebar-content > .folder-group', 1)),
        // Where no groups are shown, a folder is not dragged into one or out of it.
        ...[['folder', 'true true true'], ['state', 'false false true']].map(([group, equals]) => after(BY(group)
          + "{ const at = (path) => { const el = document.createElement('div'); el.className = 'project-group'; el.dataset.projectPath = path; return el; };"
          + say(`[[0, 1], [1, 0], [0, 4]].map(([a, b]) => ListHand.canMeet(at(${JSON.stringify(DIRS)}[a]), at(${JSON.stringify(DIRS)}[b]))).join(' ')`) + ' }', text('#said', equals))),
        // A star on one of its folders lifts the group, with that one first.
        after(`__standin.listeners.onProjectStars[0](['${DIRS[4]}']);` + ORDER, text('#said', 'search storefront mobile-client payments logging ui-kit sync-worker release-bot docs')),
        // Fold all, and all of it again; while a search is on only for as long as that lasts.
        ...[[true, '2 true'], [false, '0 false']].map(([fold, equals]) => (
          after(`FoldAll.setGroups(true); FoldAll.setGroups(${fold});` + say("document.querySelectorAll('#sidebar-content .folder-group-header.collapsed').length + ' ' + FolderGroups.all().every(({ folded }) => folded)"), text('#said', equals)))),
        after(FIND_1 + 'FoldAll.setGroups(true);' + say("document.querySelectorAll('#sidebar-content .folder-group-header.collapsed').length + ' ' + FolderGroups.all().some(({ folded }) => folded)"), text('#said', '1 false')),
        // The closed sidebar has the sessions in the order of the list, also those of a folded group.
        { ...text('#said', 'true'), before: [{ action: 'inject', code: CLICK_SHOP + CLOSE_SIDEBAR }, { action: 'wait', ms: 200 }, { action: 'inject', code: say("[...document.querySelectorAll('.strip-session')].map((el) => el.dataset.sessionId).join() === [...document.querySelectorAll('#sidebar-content .session-item')].filter((el) => !el.closest('#older-fold')).map((el) => el.dataset.sessionId).join()") }] },
        // The Projects tab.
        ...[count('#projects-content .folder-group .proj-row', 2), count('#projects-content .proj-row', 3), text('#fgh-projects-shop .folder-group-counts', '3 running')],
        // The quick switcher finds its folders and their sessions by its name.
        ...[['.quick-switch-row.is-project', 3], ['.quick-switch-row:not(.is-project, .is-action, .is-setting)', 5]].map(([selector, equals]) => (
          after("openQuickSwitcher(); { const input = document.querySelector('.quick-switch-input'); input.value = 'shop'; input.dispatchEvent(new Event('input')); }", count(selector, equals)))),
        // What is done with them does not go by the width.
        ].map((check) => ({ ...check, at: [340] })),
      ],
    },
    badges: {
      build(nowMs) {
        const data = emptyData();
        running(data, nowMs, [2, 2, 1, 1]);
        const task = (run) => ({ tasks: [{ label: 'watch', run }], error: null, hasTaskFile: true });
        data.tasks = {
          [DIRS[0]]: task({ running: true, state: 'running' }),
          [DIRS[1]]: task({ running: false, state: 'exited', exitCode: 0 }),
          [DIRS[3]]: task({ running: false, state: 'failed', exitCode: 1 }),
        };
        data.schedules = ['Nightly audit', 'Morning summary'].map((name, i) => (
          { id: i + 1, name, cwd: DIRS[2], projectId: null, trackId: null, enabled: true, prompt: name }));
        return data;
      },
      expect: [
        visible('.project-header button', { equals: 11 }),
        visible(`${header(0)} .project-task-btn.running`, { equals: 1 }),
        visible(`${header(3)} .project-task-btn.error`, { equals: 1 }),
        text(`${header(2)} .project-schedule-btn`, '2'),
        // Amber is for "needs you" only.
        css('.project-schedule-btn', 'color', 'rgb(181, 204, 224)'),
        // Under the pointer a header has its badges, "+" and the menu.
        ...[[1, 2], [2, 3]].map(([n, buttons]) => ({ ...visible(`${header(n)} button`, { equals: buttons }), before: [{ action: 'hover', selector: header(n) }] })),
        ...[...MENU_WAYS.map((how) => [...how, text('.ctx-menu', 'New sessionTasks…New scheduled task…Search in this folderStar: keep at the topGroup…Folder settings…Open folderCopy pathArchive all sessions…')]),
          // The button is off the page by the time the task list opens.
          [...MENU_WAYS[0], { action: 'inject', code: "[...document.querySelectorAll('.ctx-item')].find((el) => el.textContent === 'Tasks…').click()" }, { check: 'px', selector: '.task-popover', prop: 'top', min: 300 }],
        ].map((steps) => ({ ...steps.at(-1), before: steps.slice(0, -1) })),
        // Neither the menu nor its button closes the group.
        { ...count('.project-header.collapsed', 0), before: MENU_WAYS[0] },
      ],
    },
  };

  window.STANDIN_SCENARIOS = scenarios;
})();
