'use strict';
// test-support/orders-lists.js: settings and lists that two windows change at the same time, with Undo in both:
// settings, the order and the groups of the folders, stars, colors, hidden folders, names and labels.
// See test/orders-lists.test.js.
//
// What a window did is told to it as done, and Undo offers to put back what stood there before. Between the two
// another window can have changed the same thing: then its change stays, or it is said that it does not.

const { planOf, run, sessionFault, at, short } = require('./orders-plans');
const { PROJECT } = require('./orders-world');
const { SETTINGS } = require('../public/settings-list');
const { readLabels } = require('../public/session-labels');

const FOLDERS = ['/orders/a', '/orders/b', '/orders/c', '/orders/d'];
const ALL = [PROJECT, ...FOLDERS];
const VALUES = {
  keepAwake: [true, false], restoreOnStartup: ['ask', 'auto', 'off'], visibleSessionCount: ['3', '7', '20'],
  permissionMode: ['', 'plan', 'acceptEdits', '__dangerous_skip__'],
};
const ENTRIES = SETTINGS.filter(({ key, only }) => key in VALUES && only !== 'project');
const LABELS = ['tide', 'mast', 'lamp', 'rope'];

const win = (pick, windows) => 1 + pick(windows);
const folder = (pick) => pick(ALL.length);
const KINDS = {
  setting: { often: 5, make(pick, windows) { const { key } = ENTRIES[pick(ENTRIES.length)]; return [win(pick, windows), key, VALUES[key][pick(VALUES[key].length)]]; } },
  settingBack: { often: 3, make: win },
  drop: { often: 5, make: (pick, windows) => [win(pick, windows), folder(pick), folder(pick), ['before', 'after', 'into'][pick(3)]] },
  dropGroup: { often: 1, make: (pick, windows) => [win(pick, windows), folder(pick), ['before', 'after'][pick(2)]] },
  dissolve: { often: 1, make: win },
  renameGroup: { often: 1, make: (pick, windows) => [win(pick, windows), `group ${pick(9)}`] },
  fold: { often: 1, make: (pick, windows) => [win(pick, windows), !!pick(2)] },
  star: { often: 1, make: (pick, windows) => [win(pick, windows), folder(pick)] },
  color: { often: 1, make: (pick, windows) => [win(pick, windows), folder(pick), [null, 'red', 'blue'][pick(3)]] },
  hide: { often: 1, make: (pick, windows) => [win(pick, windows), 1 + pick(FOLDERS.length)] },
  rename: { often: 3, make: (pick, windows) => [win(pick, windows), pick(2), pick(4) ? `name ${pick(100)}` : ''] },
  labels: { often: 2, make: (pick, windows) => [win(pick, windows), pick(2), LABELS.filter(() => pick(2))] },
  undo: { often: 6, always: true, make: (pick, windows) => [win(pick, windows), pick(3)] },
};

/** The settings page of a window, with the real saving (settings-save.js) and fields that hold a value. */
function openSettings(world, seat) {
  const { page } = seat;
  const { names } = page;
  names.PERMISSION_MODES = [];
  page.fields = new Map(ENTRIES.map((entry) => [entry.id, { type: entry.kind === 'toggle' ? 'checkbox' : 'text', value: '', checked: false, on: {}, addEventListener(name, fn) { this.on[name] = fn; } }]));
  page.api.getSetting('global').then((stored) => {
    const row = { ...stored };
    page.settings = names.SettingsSave.create({
      entries: ENTRIES, field: (id) => page.fields.get(id), row, under: { ...UNDER }, storeKey: 'typed',
      write: (...asked) => { page.sent.push(null); return page.api.mergeSetting('global', ...asked); },
      told: ({ problem, stale, text }) => { if ((problem || stale) && text) page.failures.push(['setting', text]); }, changed() {},
    });
    for (const { key } of ENTRIES) page.settings.put(key);
  });
  page.sent = []; // for each change of a setting that is on its way: null, or what an Undo is to take away
  page.api.onSettingsChanged((patch) => page.settings?.take(patch));
}

/**
 * Notes each change in main, by whom it is and what stood there before. An Undo that takes away anything else than
 * what its window had set is a fault: nobody has seen that.
 */
function watch(world) {
  world.taken = [];
  const { handlers, meta, outside } = world.main;
  const last = new Map(); // what -> the window that changed it last
  const done = [];
  const { registry } = world.main;
  /** undoes(args, seat): null for a change that is no Undo, else what it is to take away; true: a whole change of this window. */
  const around = (channel, what, now, undoes) => {
    const handler = handlers.get(channel);
    handlers.set(channel, (event, ...args) => {
      const by = registry.windowIdOf(event);
      const [name, before] = [what(args), JSON.stringify(now(args))];
      const mine = undoes(args, world.windows[by - 1]);
      const answer = handler(event, ...args);
      const after = JSON.stringify(now(args));
      if (before === after) return answer;
      if (mine === true ? !done.some((one) => one.by === by && one.before === after && one.after === before) : mine && JSON.stringify(mine) !== before) world.taken.push({ what: name, by, from: last.get(name), was: before, is: after });
      last.set(name, by);
      if (!mine) done.push({ by, before, after });
      return answer;
    });
  };
  const keyOf = ([, patch, unset]) => Object.keys(patch).concat(unset).filter((one) => one !== 'dangerouslySkipPermissions')[0];
  around('merge-setting', keyOf, (args) => shownIn(world, keyOf(args)), (_args, { page }) => page.sent.shift());
  around('rename-session', ([id]) => `name ${short(id)}`, ([id]) => [meta(id).name], ([, , was]) => (was === undefined ? null : [was]));
  const places = () => [outside.getSetting('sidebarProjectOrder')?.order, (outside.getSetting('folderGroups')?.groups || []).map(({ id, name, folders }) => [id, name, folders])];
  around('change-folder-groups', () => 'places', places, ([{ type }]) => (type === 'back' ? true : null));
}

const UNDER = { keepAwake: false, restoreOnStartup: 'ask', visibleSessionCount: 10, permissionMode: null };
/** What counts for a setting by what main has stored, as its control has it. */
const shownIn = (world, key) => [String(world.windows[0].page.names.SettingsSave.valueOf(world.main.outside.getSetting('global') || {}, UNDER, key))];

const el = (path) => ({ dataset: { projectPath: path }, matches: () => false });
const groupEl = (id) => ({ dataset: { groupId: id }, matches: (selector) => selector === '.folder-group' });
const DOES = {
  setting: (world, [window, key, value]) => at(world, window, (_scope, page) => {
    const field = page.fields.get(ENTRIES.find((entry) => entry.key === key).id);
    if (!page.settings) return;
    if (field.type === 'checkbox') field.checked = value; else field.value = value;
    field.on.change();
  }),
  settingBack: (world, window) => at(world, window, (_scope, page) => {
    if (!page.settings?.canUndo()) return;
    const was = new Map(ENTRIES.map(({ key }) => [key, [String(page.settings.valueOf(key))]]));
    const before = page.sent.length;
    const { key } = page.settings.undo();
    if (page.sent.length > before) page.sent[before] = was.get(key);
  }),
  drop: (world, [window, from, over, mark]) => at(world, window, (scope) => (from !== over ? scope.dropFolder(el(ALL[from]), { el: el(ALL[over]), mark }, { byDrag: true }) : null)),
  dropGroup: (world, [window, over, mark]) => at(world, window, (scope) => { const [group] = scope.FolderGroups.all(); return group && !group.folders.includes(ALL[over]) ? scope.dropFolder(groupEl(group.id), { el: el(ALL[over]), mark }, { byDrag: true }) : null; }),
  dissolve: (world, window) => at(world, window, (scope) => { const [group] = scope.FolderGroups.all(); return group && scope.FolderGroups.dissolve(group.id); }),
  renameGroup: (world, [window, name]) => at(world, window, (scope) => { const [group] = scope.FolderGroups.all(); return group && scope.FolderGroups.rename(group.id, name); }),
  fold: (world, [window, folded]) => at(world, window, (scope) => { const [group] = scope.FolderGroups.all(); if (group) scope.FolderGroups.fold(group.id, folded); }),
  star: (world, [window, n]) => at(world, window, (_scope, page) => page.names.ProjectStars.item(ALL[n]).onClick()),
  color: (world, [window, n, color]) => at(world, window, (_scope, page) => page.names.PinColors.folderItem(ALL[n]).submenu.flatMap((item) => item.dots || [item]).find((item) => (color ? item.label.toLowerCase() === color : item.label === 'None'))?.onClick()),
  hide: (world, [window, n]) => at(world, window, (scope) => (scope.cachedAllProjects.some((one) => one.projectPath === ALL[n]) ? scope.hideFolder(ALL[n], ALL[n]) : null)),
  rename: (world, [window, n, name]) => at(world, window, (scope) => { const row = scope.sessionMap.get(world.sessions[n]); return row && scope.saveSessionName(row, name); }),
  /** As the box "Labels…" saves them (session-labels.js). */
  labels: (world, [window, n, labels]) => at(world, window, async (scope, page) => {
    const row = scope.sessionMap.get(world.sessions[n]);
    if (!row) return;
    const before = row.labels || [];
    if ((await page.api.setSessionLabels(row.sessionId, labels, before)).ok) scope.noteLabels(row, before, labels);
  }),
  undo: (world, [window, n]) => at(world, window, async (_scope, page) => {
    const notes = page.notes.filter(({ action }) => action && (!action.still || action.still()));
    const note = notes.at(-1 - n) || notes.at(-1);
    if (!note) return;
    page.notes = page.notes.filter((one) => one !== note);
    await note.action.run();
  }),
};

function listFault(world) {
  if (world.taken.length) return { kind: `Undo took a newer change of another window: ${world.taken[0].what.replace(/ .*/, '')}`, ...world.taken[0] };
  const { outside, meta } = world.main;
  const groups = outside.getSetting('folderGroups')?.groups || [];
  const order = outside.getSetting('sidebarProjectOrder')?.order || [];
  const stars = outside.getSetting('starredProjects') || [];
  const colors = outside.getSetting('folderColors') || [];
  const hidden = outside.getSetting('global')?.hiddenProjects || [];
  for (const { id: window, page } of world.windows) {
    const { scope, names } = page;
    const differ = (what, says, is) => (JSON.stringify(says) === JSON.stringify(is) ? null : { kind: `another ${what}`, window, says, is });
    const found = differ('list of groups', scope.FolderGroups.all(), groups) || differ('order', scope.projectOrder, order)
      || differ('stars', ALL.filter((one) => names.ProjectStars.has(one)), ALL.filter((one) => stars.includes(one)))
      || differ('colors', ALL.map((one) => names.PinColors.folderItem(one).hint), ALL.map((one) => (colors.find(({ folder: other }) => other === one)?.color || '').replace(/^./, (first) => first.toUpperCase())))
      || differ('folders', scope.cachedAllProjects.map((one) => one.projectPath), ALL.filter((one) => !hidden.includes(one)))
      || differ('labels', world.sessions.map((id) => scope.sessionMap.get(id).labels), world.sessions.map((id) => readLabels(meta(id).labels)));
    if (found) return found;
    for (const { key, id, kind } of ENTRIES) {
      const [is] = shownIn(world, key);
      const field = page.fields.get(id);
      const wrong = differ(`setting ${key}`, String(page.settings.valueOf(key)), is) || differ(`text at ${key}`, String(kind === 'toggle' ? field.checked : field.value), is);
      if (wrong) return wrong;
    }
  }
  return sessionFault(world);
}

const more = { folders: FOLDERS, onPage: openSettings };
module.exports = { planOf: (seed, options) => planOf(seed, KINDS, options), faultOf: (plan, options) => run(plan, DOES, listFault, { ...options, ...more, begin: watch }) };
