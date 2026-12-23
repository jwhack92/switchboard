'use strict';

// What the random user does with the newest of all (day.js has the ones before): settings that are saved
// as they are changed, and their Undo; what is typed at any place and outlives Escape, another view, a
// reload, a crash of the page and its window; "Archive all" and its Undo; Enter alone at a question; the
// menus with the arrow keys; a new session with an old first message; the sessions that changed a file;
// a day of the week in the search; a session that is stopped while it starts.
//
// KEPT is what must hold after every step: a setting on screen is the one in the file, in every window.

const fs = require('fs');
const path = require('path');
const { sleep } = require('../smoke/app');
const { word, SESSIONS, PROJECTS } = require('./steps');

const GUARD_MS = 700; // an answer or an Enter sooner than this is taken for a slip (dialogs.js, typed-kept.js)
const FLUSH_MS = 700;
const LOAD_MS = 20000;
const READY = 'document.readyState === "complete" && typeof projectsLoadedOnce !== "undefined" && projectsLoadedOnce && window._getMyWindowId() != null';
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Of each kind of field some, and what is put there. wrong: is refused. folder: a folder has it too. */
const SETTINGS = {
  worktree: { id: 'sv-worktree', folder: true },
  chrome: { id: 'sv-chrome', folder: true },
  sidebarStrip: { id: 'sv-sidebar-strip' },
  questionSound: { id: 'sv-questionSound' },
  planNotice: { id: 'sv-planNotice' },
  permissionMode: { id: 'sv-perm-mode', folder: true, choices: ['plan', 'acceptEdits', ''] },
  uiScale: { id: 'sv-ui-scale', choices: ['0.9', '1', '1.2'] },
  terminalTheme: { id: 'sv-terminal-theme', choices: 'any' },
  restoreOnStartup: { id: 'sv-restore-startup', choices: ['ask', 'auto', 'off'] },
  terminalFontSize: { id: 'sv-terminal-font-size', typed: ['11', '14', '18'], wrong: '99' },
  readingSize: { id: 'sv-reading-size', typed: ['90', '120', '150'], wrong: '9' },
  visibleSessionCount: { id: 'sv-visible-count', typed: ['3', '10', '40'], wrong: '0' },
  worktreeName: { id: 'sv-worktree-name', folder: true, typed: 'word' },
  addDirs: { id: 'sv-add-dirs', folder: true, typed: 'word' },
  projectBaseDir: { id: 'sv-project-base', typed: 'word' },
};

/** Where somebody types what is not sent yet. asks: Escape asks first, and "Discard" throws it away. saved: leaving the field saves it. shared: another step, or another window, puts something else there. */
const FIELDS = {
  'new session': { at: '.new-session-dialog .sp-first-message', asks: true, open: ({ harbor }) => `showNewSessionDialog({ projectPath: ${JSON.stringify(harbor)} })` },
  start: { at: '.start-box-text[data-now]', shared: true, open: () => `(window.StartBox.open(), document.querySelectorAll('.start-box-text').forEach((el) => el.toggleAttribute('data-now', el === document.activeElement)))` },
  attempts: { at: '.attempts-text', shared: true, open: ({ harbor }) => `window.AttemptsStart.open({ projectPath: ${JSON.stringify(harbor)} })` },
  cloud: { at: '#cs-text', shared: true, open: ({ harbor }) => `window.CloudSessions.startNew(${JSON.stringify(harbor)})` },
  'next message': { at: '.nm-form .nm-field', shared: true, open: () => `(window.randomUserNext = '${SESSIONS[0].id}', window.NextMessages.open('${SESSIONS[0].id}'))` },
  'message all': { at: '.message-all-text', shared: true, open: () => 'openMessageAll()' },
  'saved prompt': { at: '.sp-editor .sp-text', shared: true, asks: true, open: () => 'window.SavedPrompts.openEditor(null)', press: '.sp-new' },
  schedule: { at: '#sd-prompt', asks: true, open: ({ harbor }) => `showScheduleDialog({ cwd: ${JSON.stringify(harbor)} })` },
  todo: { at: '.ws-todo-input', open: ({ projectId }) => `(clickTab('projects'), selectProject('${projectId}', { tab: 'plan' }))`, press: '#plan-todo-add' },
  commit: { at: '#git-commit-text', shared: true, open: ({ projectId }) => `(clickTab('projects'), selectProject('${projectId}', { tab: 'git' }))`, press: '#git-workspace-changes-tab' },
  merge: { at: '.gl-message textarea', open: ({ projectId, harbor }) => `window.GitLand.open({ place: { projectId: '${projectId}', folderPath: ${JSON.stringify(harbor)} }, branches: ['berth/ready'], into: 'berth/plain' })` },
  'project name': { at: '#ws-set-name', saved: true, open: ({ projectId }) => `(clickTab('projects'), selectProject('${projectId}', { tab: 'settings' }))` },
  branch: { at: '#ws-set-branch', saved: true, open: ({ projectId }) => `(clickTab('projects'), selectProject('${projectId}', { tab: 'settings' }))` },
  'folder setting': { at: '#sv-add-dirs', saved: true, open: ({ dunes }) => `openSettingsViewer('project', ${JSON.stringify(dunes)}).then(() => SettingsFind.reveal('sv-add-dirs'))` },
  'set name': { at: '.start-sets input[type="text"]', shared: true, menu: ['Start sets', 'Save as a set'] },
  search: { at: '#search-input', shared: true, search: true, open: () => `clickTab('sessions')` },
};
const WAYS = ['Escape', 'view', 'reload', 'crash', 'window'];
const MENUS = { row: 0, folder: 0, view: '#view-menu-btn', header: '#header-more-btn', new: '#new-menu-btn' };

/** For the page: { wrong } of what stands in the settings and is not what the file has. */
const KEPT = `(async () => {
  const wrong = [];
  const viewer = document.getElementById('settings-viewer');
  const [of, save] = [window._settingsOf, window._settingsSave];
  if (!of || !save || !viewer.getClientRects().length) return wrong;
  const [own, all, defaults] = await Promise.all([window.api.getSetting(of.scope === 'global' ? 'global' : 'project:' + of.projectPath), window.api.getSetting('global'), window.api.getSettingDefaults()]);
  if (window._settingsSave !== save) return wrong;
  const has = (row, key) => row && (key === 'permissionMode' ? row.permissionMode !== undefined || row.dangerouslySkipPermissions !== undefined : row[key] !== undefined && row[key] !== null);
  const refused = new Set(save.problems().map(({ entry }) => entry.key));
  for (const { id, key, kind } of SettingsList.settingsOf(of.scope !== 'global')) {
    const el = viewer.querySelector('#' + id);
    // The lists of voices, shells and sets hold only what is there now.
    if (!key || !el || refused.has(key) || ['speechVoice', 'shellProfile', 'startSetOnStartup'].includes(key) || (['number', 'text', 'key'].includes(kind) && document.activeElement === el)) continue;
    const row = has(own, key) ? own : has(all, key) ? all : defaults;
    const [shown, main] = [el.type === 'checkbox' ? el.checked : el.value, SettingsSave.pick(row, key)];
    if (String(shown) !== String(el.type === 'checkbox' ? main === true : main)) wrong.push('the setting ' + key + ' of ' + (of.projectPath || 'the app') + ' is ' + JSON.stringify(shown) + ' on screen, and ' + JSON.stringify(main) + ' in the file');
  }
  return wrong;
})()`;

/** archived: ids before and after. Those that went are the ones of the folder, as many as the question said. parts: of them, those that have no row of their own but that of the work they belong to. unsaid: those in which nothing was said yet, which are gone when they are stopped. */
function judgeArchived({ before, after, inFolder, said, parts = [], unsaid = [] }) {
  const went = after.filter((id) => !before.includes(id));
  const other = went.filter((id) => !inFolder.includes(id));
  if (other.length) return `${other.join(', ')} went to the archive and is not in the folder`;
  const gone = unsaid.filter((id) => inFolder.includes(id) && !after.includes(id));
  const left = inFolder.filter((id) => !after.includes(id) && !gone.includes(id));
  if (left.length) return `${left.join(', ')} of the folder did not go to the archive`;
  return said !== null && said !== went.filter((id) => !parts.includes(id)).length + gone.length ? `the question named ${said} sessions, and ${went.length} went to the archive` : '';
}

function createKept({ run, promised, tools }) {
  const { click, clickNth, choose, pick, press, inRowMenu, answerQuestion, runningOne, isThere, comes, insert, all, countOpen, VIEW_MENU, MOST_OPEN, windows } = tools;
  const say = JSON.stringify;
  const fault = (rule, text) => ({ found: [{ rule, text }] });
  const typed = new Map(); // window and field -> the text that was left there

  async function until(ask, ms = 5000) {
    for (const from = Date.now(); Date.now() - from < ms; await sleep(50)) if (await ask()) return true;
    return false;
  }
  const onSessions = async (page) => { if (await page.value('activeTab !== "sessions"')) await click(page, '.sidebar-tab[data-tab="sessions"]'); };

  /** Nothing lies over the page. What was typed in a box is thrown away with it, as its question says. */
  async function bare(page) {
    for (let i = 0; i < 8 && await page.value('!!document.querySelector(KEY_LAYERS)'); i++) {
      const asks = await page.value(`document.querySelector('.app-dialog .add-project-actions button:last-child')?.textContent || ''`);
      if (asks || await isThere(page, '.quit-question')) await sleep(GUARD_MS);
      if (asks === 'Discard') { forget(page); await page.sayYes(); } else await page.escape();
      await sleep(60);
    }
  }
  const forget = (page) => { for (const key of typed.keys()) if (key.startsWith(page.targetId)) typed.delete(key); };

  async function reloaded(page) {
    await page.value('window.randomUserOld = true');
    await page.send('Page.reload');
    await page.waitFor('the page that was loaded again', `!window.randomUserOld && ${READY}`, LOAD_MS);
    return page;
  }

  // --- Settings ---

  const scopeOf = (folder) => (folder ? `project:${folder}` : 'global');
  const stored = (page, folder, key) => page.eval(`window.api.getSetting(${say(scopeOf(folder))}).then((row) => JSON.stringify(Object.fromEntries(Object.entries(row || {}).filter(([name]) => ${say(key === 'permissionMode' ? ['permissionMode', 'dangerouslySkipPermissions'] : [key])}.includes(name)).sort())))`);
  async function onSettings(page, folder, id) {
    await bare(page);
    if (folder) await page.eval(`openSettingsViewer('project', ${say(folder)}).then(() => 1)`);
    else if (!await page.value(`document.getElementById('settings-viewer').getClientRects().length > 0 && window._settingsOf?.scope === 'global'`)) {
      if (await isThere(page, '#settings-viewer')) await click(page, '#settings-close');
      if (!await click(page, '#global-settings-btn')) return false;
    }
    if (!await until(() => page.value(`!!document.querySelector('#settings-viewer #${id}') && window._settingsOf?.scope === '${folder ? 'project' : 'global'}'`))) return false;
    await page.value(`(SettingsFind.reveal('${id}'), 1)`);
    return true;
  }

  // --- What is typed and not sent ---

  const valueOf = (page, { at }) => page.value(`(() => { const el = [...document.querySelectorAll(${say(at)})].find((one) => one.getClientRects().length); return el ? el.value : null; })()`);
  /** Opens the place and answers what stands there, or null when it cannot be had now. */
  async function openField(page, field) {
    await bare(page);
    if (field.menu) {
      await onSessions(page);
      if (!await click(page, '#new-menu-btn')) return null;
      for (const label of field.menu) if (!await pick(page, label)) return null;
    } else await page.value(`(${field.open(run)}, 1)`);
    if (field.press) for (let i = 0; i < 60 && await valueOf(page, field) === null; i++) { await page.value(`document.querySelector(${say(field.press)})?.click()`); await sleep(100); }
    if (!await until(async () => await valueOf(page, field) !== null, 8000)) return null;
    await sleep(250); // a text that is read or put back
    return valueOf(page, field);
  }

  const steps = {
    forget, // for the hands: of a page whose box was thrown away

    /** A setting is changed, is in the file without a button, and Undo puts back what was there. */
    async setting(page, { set, n, p, end, undo, at }) {
      const { id, folder: isOfFolder, choices, typed: texts, wrong } = SETTINGS[set];
      const folder = isOfFolder && p !== null ? run[PROJECTS[p]] : null;
      if (!await onSettings(page, folder, id)) return false;
      const js = (expression) => page.value(`(() => { const el = document.querySelector('#settings-viewer #${id}'); ${expression} })()`);
      const wasRefused = await page.value(`window._settingsSave.problems().some(({ entry }) => entry.key === '${set}')`); // from before: then the field has not what is saved
      const [before, shown] = [await stored(page, folder, set), await js('return el.type === "checkbox" ? el.checked : el.value')];
      if (texts) {
        const isWrong = wrong && n === 3;
        const text = isWrong ? wrong : texts === 'word' ? `/${word(at)}` : texts[n % texts.length];
        if (!await click(page, `#settings-viewer #${id}`)) return false;
        await all(page);
        await insert(page, text);
        if (end === 'Enter') await page.enter();
        else if (end === 'Escape') await page.escape();
        else if (end === 'click') { if (!await click(page, '.sidebar-tab[data-tab="stats"]')) await page.escape(); } // the sidebar can be closed
        else page = await reloaded(page);
        // What is typed as it is by default is no value of its own (settings-save.js).
        const other = await page.eval(`Promise.all([window.api.getSetting('global'), window.api.getSettingDefaults()]).then(([all, defaults]) => ${folder ? `all?.${set} ?? ` : ''}defaults.${set})`);
        const now = async () => JSON.parse(await stored(page, folder, set))[set] ?? other;
        if (isWrong) {
          await sleep(200);
          return await stored(page, folder, set) === before ? true : fault('a wrong setting was saved', `${set} is ${say(await now())}`);
        }
        if (text !== shown && !await until(async () => String(await now()) === text)) return fault('a setting is not saved', `${set} of ${folder || 'the app'} was typed as "${text}" and left with ${end}, and is ${say(await now())}`);
        if (end !== 'Enter' || text === shown) return true;
      } else {
        if (choices) {
          const now = await js(`const free = ${choices === 'any' ? '[...el.options].map((one) => one.value)' : say(choices)}.filter((one) => one !== el.value); el.focus(); el.value = free[${n} % free.length]; el.dispatchEvent(new Event('change', { bubbles: true })); return el.value;`);
          if (now === shown) return true;
        } else if (!await click(page, `#${id} + .settings-toggle-slider`)) return false;
        if (!await until(async () => await stored(page, folder, set) !== before)) return fault('a setting is not saved', `${set} of ${folder || 'the app'} was changed from ${say(shown)}, and the file has still ${before}`);
      }
      if (!undo) return true;
      if (!await until(() => page.value(`document.getElementById('settings-undo').style.visibility === 'visible' && document.getElementById('settings-undo').title.startsWith('Undo: ')`))) return true; // another one came between
      if (!await click(page, '#settings-undo')) return true;
      if (!await until(async () => await stored(page, folder, set) === before)) return fault('Undo puts back something else', `${set} was ${before}, and after Undo it is ${await stored(page, folder, set)}`);
      const back = await js('return el.type === "checkbox" ? el.checked : el.value');
      return back === shown || wasRefused ? true : fault('Undo puts back something else', `${set} was ${say(shown)} on screen, and after Undo it is ${say(back)}`);
    },

    /** A text at any place, and the way out of it: it is there again. */
    async typed(page, { field: name, by, keep, at }) {
      const field = FIELDS[name];
      if (by === 'window' && windows().length < 2) by = 'reload';
      // Escape there is the way to have the whole list again, and after a crash a window begins with all of it (list-place.js).
      if (field.search) by = by === 'Escape' || by === 'view' ? 'view' : 'reload';
      const place = `${page.targetId} ${name}`;
      const found = await openField(page, field);
      if (found === null) return false;
      const left = typed.get(place);
      if (left && !field.shared && !field.saved && !found.includes(left)) return fault('what was typed is gone', `${name}: "${left}" was left there, and now there is "${found.slice(0, 80)}"`);
      const text = field.search ? 'boat' : name === 'branch' ? `berth/${word(at)}` : `typed ${word(at)}`;
      await page.value(`(() => { const el = [...document.querySelectorAll(${say(field.at)})].find((one) => one.getClientRects().length); document.querySelectorAll('[data-random-field]').forEach((one) => one.removeAttribute('data-random-field')); el.setAttribute('data-random-field', ''); })()`);
      if (!await click(page, '[data-random-field]')) return false;
      await all(page);
      await insert(page, text);
      if (await valueOf(page, field) !== text) return false; // the page was drawn again under it
      if (by === 'Escape') {
        await page.escape();
        await sleep(200);
        // Enter alone is no "Discard".
        if (await isThere(page, '.app-dialog')) { await sleep(GUARD_MS); await page.enter(); await sleep(100); }
        const still = await valueOf(page, field);
        if (still !== null && field.asks && still !== text) return fault('what was typed is gone', `${name}: after Escape and Cancel there is "${still.slice(0, 80)}" and not "${text}"`);
        if (still === text && field.asks) { await bare(page); return true; }
      } else if (by === 'view') {
        await page.value(`(clickTab('stats'), 1)`);
        await sleep(200);
        // The box stays over the other view, and to take it away would throw the text away.
        if (field.asks && await valueOf(page, field) === text) { await bare(page); return true; }
      }
      else if (by === 'reload') page = await reloaded(page);
      else if (by === 'crash') {
        await sleep(FLUSH_MS); // the words of the last moment may go with a crash (typed-drafts.js)
        const next = await tools.crash(page);
        page = next === page ? await reloaded(page) : next; // it has crashed too often just now
      }
      else {
        const other = windows().find((one) => one !== page);
        const own = await openField(other, field);
        await bare(other);
        if (own) return false; // it has a text of its own there
        page.leaving = Date.now();
        page.send('Page.close').catch(() => {});
        if (!await tools.gone(page)) return false;
        page = other;
      }
      const now = await openField(page, field);
      if (now === null) return true;
      if (!now.includes(text)) return fault('what was typed is gone', `${name}: after ${by} there is "${now.slice(0, 80)}" and not "${text}"`);
      if (keep && by !== 'window') typed.set(`${page.targetId} ${name}`, text);
      else if (!field.saved) { await click(page, '[data-random-field]'); await page.value(`(() => { const el = [...document.querySelectorAll(${say(field.at)})].find((one) => one.getClientRects().length); el?.focus(); el?.select(); })()`); await page.key('Backspace', { keyCode: 8 }); typed.delete(`${page.targetId} ${name}`); }
      if (field.asks && keep) { await reloaded(page); return true; }
      await bare(page);
      return true;
    },

    /** "Archive all" of a folder: those that the question names, and Undo brings back exactly them. */
    async archiveAll(page, { p, answer, undo }) {
      await onSessions(page);
      const folder = run[PROJECTS[p]];
      const archived = () => page.value('[...sessionMap.values()].filter((s) => s.archived).map((s) => s.sessionId)');
      const id = await page.value(`[...document.querySelectorAll('#sidebar-content .project-header')].find((h) => h.textContent.includes(${say(PROJECTS[p])}))?.id || null`);
      if (!id || await page.value('!!searchInput.value || showStarredOnly || showRunningOnly || showTodayOnly || showArchived || !!SessionLabels.filter()?.names?.length')) return false;
      const before = await archived();
      if (!await choose(page, `#sidebar-content #${id} .project-more-btn`, 'Archive all sessions')) return false;
      await until(async () => await isThere(page, '.app-dialog') || await page.value('/rchived /.test(document.getElementById("status-bar-note").textContent)'), 3000);
      const title = await page.value(`document.querySelector('.app-dialog h3')?.textContent || null`);
      const inFolder = await page.value(`[...sessionMap.values()].filter((s) => s.projectPath === ${say(folder)} && !s.archived).map((s) => s.sessionId)`);
      const parts = await page.value(`${say(inFolder)}.filter((id) => { const last = SessionChains.partsOf({ sessionId: id }).at(-1).sessionId; return last !== id && !SessionChains.ownRows(last).includes(id); })`);
      const unsaid = await page.value('[...pendingSessions.keys()]');
      const running = SESSIONS.map((one) => one.id).filter((one) => tools.isStarted(one));
      if (title && !title.startsWith('Archive all')) return false;
      if (title && answer !== 'yes') {
        await sleep(GUARD_MS);
        // Enter alone does nothing that cannot be undone.
        const danger = await isThere(page, '.app-dialog .app-dialog-danger');
        if (answer === 'Enter' && danger) await page.enter(); else await page.escape();
        await sleep(300);
        return say(await archived()) === say(before) ? true : fault('No does it all the same', `${title} was answered with ${answer}`);
      }
      // Not surely: one that begins something meanwhile is left alone, and that is said.
      if (title) { for (const one of inFolder.filter((id) => running.includes(id))) tools.noteStopped(one, false); await answerQuestion(page, 'yes'); }
      // The ones that run are stopped first, and one that does not end is said.
      const said = title ? Number(/all (\d+)/.exec(title)?.[1]) : null;
      const wanted = title ? inFolder : null;
      if (!title) { await sleep(300); return true; }
      if (inFolder.some((one) => tools.isDeaf(one))) return true;
      let how = '';
      const isSaid = () => page.value('/not archived/.test(document.getElementById("status-bar-note").textContent + document.querySelector(".app-dialog")?.textContent)'); // one that began something meanwhile
      if (!await until(async () => await isSaid() || !(how = judgeArchived({ before, after: await archived(), inFolder: wanted, said, parts, unsaid })), 15000)) return fault('the archive has others', how);
      if (await isSaid()) return true;
      if (!undo || !await until(() => page.value('/^Archived \\d+/.test(document.getElementById("status-bar-note").textContent)'))) return true;
      if (!await click(page, '#status-bar-note button')) return true;
      if (await until(async () => say((await archived()).sort()) === say([...before].sort()), 8000)) return true;
      return fault('Undo puts back something else', `archived before: ${before.length}, after Undo: ${(await archived()).length}`);
    },

    /** A question before something is lost: Enter alone is Cancel. */
    async enterIsNo(page, { s }) {
      const id = runningOne(s);
      if (!id || !await page.value(`openSessions.has(${say(id)})`) || !await inRowMenu(page, id, 'Stop')) return false;
      if (!await comes(page, '.app-dialog', 12)) { tools.noteStopped(id); return true; } // it rests, and nothing is lost by it
      const isDanger = await isThere(page, '.app-dialog .app-dialog-danger');
      if (!isDanger) tools.noteStopped(id);
      await sleep(GUARD_MS);
      await page.enter();
      await sleep(300);
      if (!isDanger) return true;
      if (await isThere(page, '.app-dialog')) return fault('Enter does not close a question', await page.value('document.querySelector(".app-dialog").textContent.slice(0, 120)'));
      return tools.isAlive(id) ? true : fault('Enter alone stopped a session', `${id} has ended`);
    },

    /** Through a menu with the arrow keys, into "More", and out. Nothing is chosen. */
    async menu(page, { which, s, down }) {
      await onSessions(page);
      const folder = await page.value(`(() => { const all = [...document.querySelectorAll('#sidebar-content .project-header')]; return all.length ? all[${s} % all.length].id : ''; })()`);
      if (which === 'folder' && !folder) return false;
      const at = MENUS[which] || (which === 'row' ? `#sidebar-content .session-item[data-session-id="${SESSIONS[s].id}"] .session-more-btn` : `#sidebar-content #${folder} .project-more-btn`);
      if (!await click(page, at) || !await comes(page, '.ctx-menu', 10)) return false;
      for (let i = 0; i < down; i++) {
        await page.key('ArrowDown', { keyCode: 40 });
        if (!await page.value(`document.activeElement.matches('.ctx-item')`)) return fault('the keyboard left a menu', `after ${i + 1} times Down it is in ${await page.value('document.activeElement.className')}`);
      }
      const twice = await page.value(`(() => { const names = [...document.querySelectorAll('.ctx-menu')].at(-1).querySelectorAll('.ctx-label'); const all = [...names].map((el) => el.textContent); return all.filter((one, i) => all.indexOf(one) !== i); })()`);
      if (twice.length && which !== 'new') return fault('a menu has an entry twice', `${which}: ${twice.join(', ')}`);
      if (await page.value(`document.activeElement.matches('.ctx-item[aria-haspopup]')`)) {
        await page.key('ArrowRight', { keyCode: 39 });
        if (!await comes(page, '.ctx-menu ~ .ctx-menu', 10)) return fault('More does not open', `${which}, with the arrow key`);
        await page.key('ArrowLeft', { keyCode: 37 });
      }
      for (let i = 0; i < 3 && await isThere(page, '.ctx-menu'); i++) { await page.escape(); await sleep(40); }
      return await isThere(page, '.ctx-menu') ? fault('no way out', `the menu ${which} does not close`) : true;
    },

    /** A new session with the first message of an old one, and some words more. */
    async firstMessage(page, { s, end, at }) {
      if (await countOpen() >= MOST_OPEN) return false;
      const { id } = SESSIONS[s];
      if (!await inRowMenu(page, id, 'New session with its first message') || !await comes(page, '.start-box-overlay .start-box-text')) return false;
      const field = `document.querySelector('.start-box-overlay .start-box-text')`;
      await until(() => page.value(`!!${field}?.value`), 1000);
      const text = await page.value(`${field}?.value`);
      const isMine = await page.value(`!document.querySelector('.start-box-overlay .start-box-problem')?.textContent`);
      if (isMine && text !== SESSIONS[s].title) return fault('the first message is another one', `of "${SESSIONS[s].title}" the field has "${text}"`);
      if (end === 'nothing') return true;
      await page.value(`${field}.setSelectionRange(${field}.value.length, ${field}.value.length)`);
      await insert(page, ` again ${word(at)}`);
      if (end === 'Escape') { await page.escape(); return true; }
      const whole = `${text} again ${word(at)}`;
      await sleep(GUARD_MS);
      await page.enter();
      for (let i = 0; i < 60; i++) {
        if (await page.value(`${field}?.value`) !== whole) { promised.start(whole); return true; }
        if (await page.value(`!!document.querySelector('.start-box-overlay .start-box-problem')?.textContent`)) return true;
        await sleep(50);
      }
      return true;
    },

    /** "Sessions that changed it" of a file beside the terminal, and one of them. */
    async changedBy(page, { n }) {
      const id = await page.value('activeSessionId');
      if (!id || !await page.value(`openSessions.has(${say(id)})`)) return false;
      await page.value(`(openFileInPanel(${say(id)}, ${say(path.join(run.harbor, 'README.md'))}), 1)`);
      if (!await comes(page, '#file-panel-viewer .viewer-more-btn', 40) || !await choose(page, '#file-panel-viewer .viewer-more-btn', 'Sessions that changed it')) return false;
      if (!await until(() => page.value(`!/^Looking/.test(document.querySelector('.ctx-item')?.textContent)`), 10000)) return fault('nobody says who changed a file', 'the menu stays at "Looking"');
      if (!await isThere(page, '.ctx-menu')) return true; // something else took its place
      if (!await isThere(page, '.ctx-item:not(.disabled)')) return fault('nobody says who changed a file', 'no session is known for README.md');
      if (!await clickNth(page, '.ctx-item:not(.disabled)', n)) return false;
      return await comes(page, '#jsonl-viewer', 100) ? true : fault('a change does not open', `the message history is not there (row ${n})`);
    },

    /** A day of the week in the search: what it says it found is of that day. */
    async weekday(page, { day }) {
      await onSessions(page);
      if (!await click(page, '#search-input') || !await page.value('document.activeElement === searchInput')) return false;
      await all(page);
      await insert(page, WEEKDAYS[day]);
      await sleep(900);
      const other = await page.value(`searchInput.value === '${WEEKDAYS[day]}' ? [...document.querySelectorAll('.session-item .session-passage')].map((el) => el.textContent.toLowerCase()).filter((text) => text.startsWith('started ') && !text.includes('${WEEKDAYS[day]}')) : []`);
      return other.length ? fault('the search finds another day', `for ${WEEKDAYS[day]}: ${other[0]}`) : true;
    },

    /** Somebody opens the wrong one and stops it at once, while its program starts. */
    async halfStarted(page, { s, ms }) {
      const { id } = SESSIONS[s];
      if (tools.isStarted(id) || await countOpen() >= MOST_OPEN + 2) return false; // it is gone again at once
      if (!await click(page, `#sidebar-content .session-item[data-session-id="${id}"] .session-summary`)) return false;
      await sleep(ms);
      if (await page.value('activeSessionId') !== id) return true;
      tools.mayEndSoon(id);
      if (!await click(page, '#terminal-stop-btn')) return true;
      if (await comes(page, '.app-dialog', 6)) await answerQuestion(page, 'yes');
      const runs = `(() => { const e = openSessions.get(${say(id)}); return !!e && !e.closed && !e.openFailure; })()`;
      // Stopped in the page and gone among the programs, whichever of the two was first.
      if (await until(async () => { await tools.hear(); return !await page.value(runs) && !tools.isAlive(id); }, 12000)) return true;
      return fault('what was ended still runs', `${id} was stopped ${ms} ms after it was opened: the page says ${await page.value(runs) ? 'it runs' : 'it has ended'}, and its program ${tools.isAlive(id) ? 'runs' : 'is gone'}`);
    },

    crash: async (page) => await tools.crash(page) !== page,
  };
  return steps;
}

module.exports = { createKept, judgeArchived, KEPT, SETTINGS, FIELDS, WAYS, MENUS };
