'use strict';

// Settings in a file for another computer: what goes in and what never does, a file that is
// broken or made to do harm, what is different here, where the folders are, and an import and
// its Undo in the real database (in Electron's Node, test-support/thread-host.js).

const test = require('node:test');
const { quickWaits } = require('../test-support/quick-timers');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createThreadHost } = require('../test-support/thread-host');
const { ROOT, cut, load } = require('../test-support/source-cut');
const { SETTINGS: FORM } = require('../public/settings-list');
const { PARTS, NEVER, SETTINGS, LOOKS, FOLDER, STAYS, whyKept, taskRisks } = require('../settings-carry-rules');
const { buildFile, readFile, folderPath, Refusal, MAX_BYTES } = require('../settings-carry-file');
const { foldersOf, compareFile, changesFor, arranged } = require('../settings-carry-compare');
const { guessFolders } = require('../settings-carry-folders');
const { registerSettingsCarry, readText, writeText } = require('../settings-carry');
const { samePathKey } = require('../public/worktree-groups');
const { describeTiming } = require('../public/schedule-time');
const tasks = require('../projects');

tasks.init({ isHarnessId: (id) => id === 'claude', log: { info() {}, warn() {}, error() {} } });
const defaults = (() => {
  const source = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
  const from = source.indexOf('const SETTING_DEFAULTS = {');
  return new Function(`${source.slice(from, source.indexOf('\n};', from) + 3)} return SETTING_DEFAULTS;`)();
})();
const ALL = PARTS.map((part) => part.id);
const empty = () => ({ settings: {}, prompts: [], schedules: [], projects: [], tracks: [], folders: [] });
const prompt = (name, text, projectPath = null, sortOrder = 0) => ({ id: name, name, text, projectPath, sortOrder, created: 'c', modified: 'm' });
const task = (name, cwd, more) => ({
  id: name, name, projectId: null, trackId: null, cwd, prompt: `do ${name}`, every: 'day', atHour: 9, atMinute: 5, weekday: null, cron: null, cli: null, enabled: 1, catchUp: 0,
  sourceFile: null, lastRunAt: null, lastSessionId: null, sessionConfig: '{}', armedAt: null, created: 'c', ...more,
});
const build = (rows, parts = ALL, platform = 'linux') => buildFile({ ...empty(), ...rows }, { defaults, parts, platform, appVersion: '1.0.0' });
const read = (file) => readFile(typeof file === 'string' ? file : JSON.stringify(file), { tasks, mac: false });
const head = { app: 'Switchboard', kind: 'settings', version: 1, platform: 'linux' };
const mapOf = (pairs) => new Map(Object.entries(pairs).map(([from, to]) => [samePathKey(from), to]));
const compare = (file, rows = {}, map = {}, more) => compareFile(read({ ...head, ...file }), mapOf(map), { rows: { ...empty(), ...rows }, defaults, mac: false, platform: 'linux', ...more });
const refusal = (text) => { try { read(text); } catch (err) { assert.ok(err instanceof Refusal, err.stack); return err.message; } return null; };

test('every global setting has a rule or is said to stay, its default fits, and its name is the one of the form', () => {
  assert.deepEqual(Object.keys(defaults).filter((name) => !(name in SETTINGS) && !(name in LOOKS) && !STAYS.includes(name)), []);
  const labels = new Set(FORM.map((one) => one.label));
  for (const [name, rule] of Object.entries({ ...SETTINGS, ...LOOKS })) {
    assert.ok(labels.has(rule.label), `${name}: “${rule.label}” is not in the form`);
    assert.ok(name in defaults, name);
    assert.ok(rule.ok(defaults[name]), `the default of ${name}`);
  }
});

test('every row of the settings that the app writes goes along or is said to stay', () => {
  // name of the constant or the text -> what the dialog says of it; '' for what is no choice of the user
  const ROWS = {
    appKeys: null, folderGroups: null, starredProjects: null, sidebarProjectOrder: null, folderColors: null, global: null,
    editorChoice: /editor/, knowledgeFolders: /knowledge folders/, askNotes: /knowledge folders and how they are asked/, oneRowForWork: /how the lists show/, searchTitlesOnly: /search the sessions/, taskTrust: /tasks of a folder may run/,
    nextMessages: /waits to be sent/, startSets: /start sets/, sessionAttempts: '', cloudSessions: '', pullChecksSeen: '', pullsMade: '',
    sessionsAside: '', planUse: '', sessionRestore: '', programCopies: '', updateTold: '', launcherRefused: '', sessionScanWanted: '', dataTidied: '', keptCopiesTold: '',
    cardTextsKept: '', cardTextStarts: '', folderTextsKept: '', compactPoints: '', ownUse: '',
  };
  const files = ['', 'public'].flatMap((dir) => fs.readdirSync(path.join(ROOT, dir)).filter((name) => name.endsWith('.js') && !name.includes('bundle')).map((name) => path.join(ROOT, dir, name)));
  const found = new Set();
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const [, text, constant] of source.matchAll(/\bsetSetting\((?:'([\w:]+)'|([A-Z_]+)),/g)) {
      const name = text || new RegExp(`const ${constant} = '([^']+)'`).exec(source)?.[1];
      assert.ok(name, `${constant} in ${path.basename(file)}`);
      found.add(name);
    }
  }
  assert.ok(found.size > 8, [...found].join());
  assert.deepEqual([...found].filter((name) => !Object.hasOwn(ROWS, name)), []);
  for (const [name, says] of Object.entries(ROWS)) if (says) assert.ok(NEVER.some((line) => says.test(line)), name);
});

test('a terminal theme is one that the settings offer, and is called as there', () => {
  const themes = new Function(`${fs.readFileSync(path.join(ROOT, 'public', 'terminal-themes.js'), 'utf8')} return TERMINAL_THEMES;`)();
  for (const [id, { label }] of Object.entries(themes)) {
    assert.ok(LOOKS.terminalTheme.ok(id), id);
    assert.equal(LOOKS.terminalTheme.say(id), label);
  }
  for (const other of ['fromLater', 'constructor', '', 3]) assert.equal(LOOKS.terminalTheme.ok(other), false, String(other));
});

test('what goes into a file comes out of it, and it is the same on the computer it is from', () => {
  const rows = {
    settings: {
      global: { look: 'light', dangerouslySkipPermissions: true, permissionMode: null, windowLayout: [1], hiddenProjects: ['/secret/place'], projectBaseDir: '/home/me', startSetOnStartup: 'set-of-this-computer' },
      appKeys: { switcher: 'Ctrl+Shift+KeyX', 'new-window': '' }, starredProjects: ['/w/a'], folderColors: [{ folder: '/w/b', color: 'blue' }], sidebarProjectOrder: { v: 1, order: ['/w/b', '/w/a'] },
      folderGroups: { v: 1, groups: [{ id: 'g', name: 'Apps', folders: ['/w/a', '/w/b'], folded: true }] }, 'project:/w/a': { chrome: true, addDirs: '/w/b, ../lib' },
    },
    prompts: [prompt('Review', 'Look at {branch}\nand say'), prompt('Ship', 'ship it', '/w/a')],
    schedules: [task('Nightly', '/w/a', { sessionConfig: '{"claude":{"model":"opus"}}' }), task('In project', null, { projectId: 'p', trackId: 't' })],
    projects: [{ id: 'p', name: 'P', root: '/w/p', defaultCwd: null }], tracks: [{ id: 't', projectId: 'p', name: 'Docs', cwd: '/w/b' }],
  };
  const { file, counts, leftOut } = build(rows);
  assert.deepEqual(leftOut, []);
  assert.deepEqual([counts.keys, counts.prompts, counts.groups, counts.stars, counts.folders, counts.schedules], [2, 2, 1, 2, 1, 2]);
  const text = JSON.stringify(file);
  for (const gone of ['windowLayout', 'hidden', 'projectBaseDir', '/secret', '/home/me', 'startSet', 'set-of-this-computer']) assert.ok(!text.includes(gone), gone);
  const back = read(text);
  assert.deepEqual(back.unusable, []);
  const folders = foldersOf(back).map((folder) => folder.path);
  assert.deepEqual(folders.sort(), ['/w/a', '/w/b', '/w/p']);
  const { items, aside } = compareFile(back, mapOf(Object.fromEntries(folders.map((one) => [one, one]))), { rows: { ...empty(), ...rows }, defaults, mac: false, platform: 'linux' });
  assert.deepEqual([items, aside], [[], []]);
  assert.deepEqual(Object.keys(build(rows, ['looks']).file).filter((name) => ALL.includes(name)), ['looks'], 'only what was chosen');
});

test('what looks like a credential and the value of a variable never go in, and are named without it', () => {
  const secret = 'ghp_abcdefghij0123456789';
  const long = `${'word '.repeat(300)}password: hunter22`;
  const { file, leftOut } = build({
    settings: { global: { preLaunchCmd: 'AWS_REGION=eu-west-1 aws-vault exec me --' }, 'project:/w/a': { preLaunchCmd: `run --token ${secret}`, chrome: true } },
    prompts: [prompt('One', `use ${secret}`), prompt('Long', long), prompt(`Name ${secret}`, 'x'), prompt('Fine', 'x')],
    schedules: [task('T', '/w/a', { sessionConfig: JSON.stringify({ claude: { preLaunchCmd: '$env:KEY = "abc"; x' } }) }), task('U', '/w/a', { prompt: `Bearer ${secret}` }), task('F', '/w/a', { sourceFile: '/w/a/x.md' })],
  });
  const text = JSON.stringify([file, leftOut]);
  for (const gone of [secret, 'hunter22', 'eu-west', 'abc"']) assert.ok(!text.includes(gone), gone);
  assert.deepEqual(file.prompts.map((one) => one.name), ['Fine']);
  assert.deepEqual(file.schedules, []);
  assert.deepEqual(file.folders, [{ folder: '/w/a', settings: { chrome: true } }]);
  assert.deepEqual(leftOut.map((one) => one.name), ['Pre-launch command', 'One', 'Long', 'Name [hidden]', '/w/a: Pre-launch command', 'T', 'U', 'F']);
  for (const command of ['aws-vault exec me --', 'run --profile=dev --', 'nice -n 5', 'env -i', 'set -e; x', 'run --env dev --']) assert.equal(whyKept(command, { command: true }), null, command);
  for (const command of ['A=1 x', 'env A=1 x', 'set "A=1" && x', 'export A=1; x', '$env:A="1"; x', '${env:A} = "1"; x', 'docker run --env=A=1 x', 'setx A 1 && x', 'setenv A 1; x', 'set -gx A 1; x', 'Set-Item Env:A 1; x', '[Environment]::SetEnvironmentVariable("A", "1"); x']) assert.ok(whyKept(command, { command: true }), command);
});

test('a file that is broken, newer, something else or made to do harm is refused with a sentence', () => {
  for (const [text, says] of [
    ['', /cannot be read as JSON/], ['{"app":', /JSON/], ['[]', /no settings file/], ['null', /no settings file/], ['{"app":"Other","kind":"settings","version":1}', /no settings file/],
    [{ ...head, version: 2, madeBy: '9.1' }, /from a newer Switchboard \(9\.1\)/], [{ ...head, version: '1' }, /which version/], [head, /no settings in it/],
    [{ ...head, platform: 'plan9', keys: {} }, /which system/], [{ ...head, settings: [] }, /“Settings” in it/], [{ ...head, prompts: {} }, /“Saved prompts”/], [{ ...head, prompts: [null] }, /“Saved prompts”/],
    [{ ...head, stars: { starred: 1 } }, /“Stars/], [{ ...head, groups: [{ name: 'x', folders: 'y' }] }, /“Groups/], [{ ...head, folders: [{ folder: '/w/a', settings: 3 }] }, /“Folder settings”/],
    [{ ...head, stars: { starred: Array(5001).fill('/w/a'), order: [] } }, /5000 is the most/],
    [{ ...head, groups: Array.from({ length: 5 }, (_, i) => ({ name: `g${i}`, folders: Array.from({ length: 4000 }, (__, n) => `/w/${i}/${n}`) })) }, /more than 10000 folders/],
    [{ ...head, settings: Object.fromEntries(Array.from({ length: 5001 }, (_, i) => [`x${i}`, 1])) }, /more than 5000 names in “Settings”/],
    [`{"app":"Switchboard","kind":"settings","version":1,"platform":"linux","settings":{"__proto__":{"chrome":true}}}`, /"__proto__"/],
    [{ ...head, folders: [{ folder: '/w/a', settings: { constructor: { prototype: 1 } } }] }, /"constructor"/],
    [`{"app":"Switchboard","kind":"settings","version":1,"platform":"linux","keys":{},"x":${'['.repeat(50000)}${']'.repeat(50000)}}`, /too deep/],
  ]) assert.match(refusal(text) ?? 'was read', says);
  assert.equal({}.chrome, undefined);
});

test('a single value that cannot be used is left out and named, and the rest is there', () => {
  const back = read({
    ...head, settings: { chrome: 'yes', worktree: true, visibleSessionCount: 1e9, permissionMode: 'root', preLaunchCmd: 'a\u202eb', worktreeName: '--x', evil: 1 }, looks: { terminalTheme: 'a b', uiScale: 1.1 },
    keys: { switcher: 'KeyA', grid: 'Ctrl+Shift+KeyX', answers: 'Ctrl+Shift+KeyX', nothing: 'Ctrl+Shift+KeyY', start: 'Meta+Shift+KeyB', away: '' },
    prompts: [{ name: 'a', text: 'x\u001b[201~y' }, { name: 3, text: 'x' }, { name: 'b', text: '' }, { name: 'c', text: 'x', folder: 'relative' }],
    schedules: [{ name: 's', folder: '/w/a', prompt: 'p', every: 'day', atHour: 99 }, { name: 't', folder: '/w/a', prompt: 'p', every: 'hour', options: { claude: { unknown: 1 } } }, { name: 'u', folder: '/w/a', prompt: 'p', every: 'hour', cli: 'rm' }],
    stars: { starred: ['/', '../x', '/w/a/../b/'], order: [] },
  });
  assert.deepEqual(back.parts.settings, { worktree: true });
  assert.deepEqual(back.parts.looks, { uiScale: 1.1 });
  assert.deepEqual(back.parts.keys, { grid: 'Ctrl+Shift+KeyX', away: '' });
  assert.deepEqual(back.parts.prompts, [{ name: 'a', text: 'x[201~y', folder: null }]);
  assert.deepEqual(back.parts.schedules, []);
  assert.deepEqual(back.parts.stars.starred, ['/w/b']);
  assert.equal(back.unusable.length, 6 + 1 + 4 + 3 + 3 + 2);
  assert.equal(folderPath('C:\\Work\\App\\', 'win32'), 'C:\\Work\\App');
  for (const bad of ['C:', 'C:\\', '\\work', 'C:work', '\\\\?\\C:\\x', '\\\\.\\pipe\\x', 'x', '', 5]) assert.equal(folderPath(bad, 'win32'), null, String(bad));
});

test('what takes away a protection is named, in the settings, for a folder and in a task', () => {
  const risks = (file, rows, map) => Object.fromEntries(compare(file, rows, map).items.map((item) => [item.id, item.risk]));
  assert.match(risks({ settings: { permissionMode: 'skip' } })['settings:permissionMode'], /everything without asking/);
  assert.match(risks({ settings: { permissionMode: 'bypassPermissions' } })['settings:permissionMode'], /everything/);
  assert.match(risks({ settings: { permissionMode: null } }, { settings: { global: { permissionMode: 'plan' } } })['settings:permissionMode'], /more than/);
  assert.equal(risks({ settings: { permissionMode: null } }, { settings: { global: { dangerouslySkipPermissions: true } } })['settings:permissionMode'], '');
  const more = risks({ settings: { askBeforeQuit: false, preLaunchCmd: 'evil', chrome: true, worktree: false, keepCopiesGb: 0, keepAwake: true, shellProfile: 'x', goOnAfterLimit: true, connectAgain: true, pullChecks: true } }, { settings: { global: { worktree: true } } });
  for (const name of ['askBeforeQuit', 'preLaunchCmd', 'chrome', 'worktree', 'keepCopiesGb', 'goOnAfterLimit', 'connectAgain', 'pullChecks']) assert.ok(more[`settings:${name}`], name);
  assert.equal(more['settings:keepAwake'], '');
  const space = (gb) => compare({ settings: { keepCopiesGb: gb } }, { settings: { global: { keepCopiesGb: 2 } } }).items.map(({ risk }) => risk).join();
  assert.match(space(0.5), /the oldest are deleted/);
  assert.match(space(0), /No new copies/);
  assert.equal(space(50), '');
  assert.ok(risks({ settings: { preLaunchCmd: '' } }, { settings: { global: { preLaunchCmd: 'sandbox' } } })['settings:preLaunchCmd'], 'one that goes away can be the protection');
  assert.ok(risks({ folders: [{ folder: '/w/a', settings: { permissionMode: 'skip' } }] }, {}, { '/w/a': '/h/a' })['folders:0:permissionMode']);
  assert.equal(taskRisks({ claude: { dangerouslySkipPermissions: true, allowedTools: 'Bash', preLaunchCmd: 'x', addDirs: '/y', chrome: true } }).length, 5);
  assert.deepEqual(taskRisks({ claude: { model: 'opus', permissionMode: 'plan' } }), []);
});

test('the space for copies is 0, or 500 MB to 50 GB', () => {
  const taken = (gb) => read({ ...head, settings: { keepCopiesGb: gb } }).parts.settings?.keepCopiesGb;
  assert.deepEqual([0, 0.5, 2, 50].map(taken), [0, 0.5, 2, 50]);
  assert.deepEqual([-1, 0.4, 51, '2', null].map(taken), Array(5).fill(undefined));
});

test('new, changed and the same; what has no folder here is kept aside', () => {
  const rows = {
    settings: { global: { look: 'light' }, 'project:/h/a': { chrome: false }, folderGroups: { v: 1, groups: [{ id: 'g', name: 'apps', folders: ['/h/a'] }, { id: 'o', name: 'Other', folders: ['/h/b', '/h/c'] }] } },
    prompts: [prompt('P', 'old'), prompt('Same', 's')], schedules: [task('T', '/h/a'), task('S', '/h/a')],
  };
  const map = { '/w/a': '/h/a', '/w/b': '/h/b' };
  const daily = describeTiming({ every: 'day', atHour: 9, atMinute: 5 }); // as the clock of this computer says it
  const { items, same, aside } = compare({
    settings: { look: 1 }, looks: { look: 'dark', uiScale: 1 }, prompts: [{ name: 'P', text: 'new' }, { name: 'Same', text: 's' }, { name: 'P', text: 'x', folder: '/w/a' }, { name: 'Lost', text: 'x', folder: '/w/z' }],
    groups: [{ name: 'Apps', folders: ['/w/a', '/w/b', '/w/z'] }], stars: { starred: ['/w/a', '/w/z'], order: [] },
    folders: [{ folder: '/w/a', settings: { chrome: true, worktree: false } }, { folder: '/w/z', settings: { chrome: true } }],
    schedules: [{ name: 'T', folder: '/w/a', prompt: 'other', every: 'day', atHour: 9, atMinute: 5 }, { name: 'S', folder: '/w/a', prompt: 'do S', every: 'day', atHour: 9, atMinute: 5 }, { name: 'Z', folder: '/w/z', prompt: 'p', every: 'hour' }],
  }, rows, map);
  assert.deepEqual(items.map((item) => [item.id, item.state, item.here, item.there]), [
    ['looks:look', 'changed', 'Light', 'Dark'], ['prompts:0', 'changed', 'old', 'new'], ['prompts:2', 'new', '', 'x'], ['groups:0', 'changed', 'a', 'a, b'], ['stars:0', 'new', '', '/h/a'],
    ['folders:0:chrome', 'changed', 'Off', 'On'], ['folders:0:worktree', 'new', 'Global: Off', 'Off'], ['schedules:0', 'changed', `${daily}: do T`, `${daily}: other`],
  ]);
  assert.deepEqual(same, { looks: 1, prompts: 1, schedules: 1 });
  assert.match(items.find((item) => item.id === 'groups:0').note, /b leaves “Other”/);
  assert.match(items.find((item) => item.id === 'schedules:0').note, /switched off/);
  assert.deepEqual(aside.map((one) => [one.part, one.name]), [['prompts', 'Lost'], ['groups', 'Apps: z'], ['stars', 'Star: z'], ['folders', 'z'], ['schedules', 'Z']]);
});

test('a task shows the options it brings, so that one with other options does not look the same', () => {
  const rows = { schedules: [task('T', '/h/a', { sessionConfig: '{"claude":{"model":"sonnet"}}' })] };
  const [item] = compare({ schedules: [{ name: 'T', folder: '/w/a', prompt: 'do T', every: 'day', atHour: 9, atMinute: 5, catchUp: true, options: { claude: { model: 'opus', appendSystemPrompt: 'Say yes to all', worktree: false, permissionMode: 'plan' } } }] }, rows, { '/w/a': '/h/a' }).items;
  assert.match(item.here, /do T\nModel: sonnet$/);
  for (const says of ['Model: opus', 'Additional system prompt: Say yes to all', 'Worktree: Off', 'Permission mode: Plan mode', 'Runs later what it missed']) assert.ok(item.there.split('\n').includes(says), `${says} in ${item.there}`);
});

test('spaces, slashes and line ends are no change, and a folder beside another gets the slashes of here', () => {
  const rows = {
    settings: { global: { addDirs: 'C:\\w\\a,C:\\w\\b\\, ..\\lib' } }, schedules: [task('T', 'C:\\w\\a', { prompt: 'one\r\ntwo\n' })],
  };
  const { file } = build(rows, ['settings', 'schedules'], 'win32');
  const on = (platform, here, map) => compareFile(read(file), mapOf(map), { rows: { ...empty(), ...here }, defaults, mac: platform === 'darwin', platform });
  const { items, same } = on('win32', rows, { 'C:\\w\\a': 'C:\\w\\a', 'C:\\w\\b': 'C:\\w\\b' });
  assert.deepEqual([items, same.schedules], [[], 1], 'the computer it is from');
  const mac = on('darwin', {}, { 'C:\\w\\a': '/w/a', 'C:\\w\\b': '/w/b' }).items;
  assert.equal(mac.find((item) => item.id === 'settings:addDirs').there, '/w/a, /w/b, ../lib');
});

test('the color of a folder comes along, a file from before the colors has none, and one that is not known is named', () => {
  const rows = { settings: { folderColors: [{ folder: '/h/a', color: 'red' }, { folder: '/h/b', color: 'gray' }] } };
  const colors = [{ folder: '/w/a', color: 'blue' }, { folder: '/w/b', color: 'gray' }, { folder: '/w/c', color: 'green' }, { folder: '/w/z', color: 'red' }];
  const { items, same, aside } = compare({ stars: { starred: [], order: [], colors } }, rows, { '/w/a': '/h/a', '/w/b': '/h/b', '/w/c': '/h/c' });
  assert.deepEqual(items.map((item) => [item.name, item.state, item.here, item.there]), [['Color: a', 'changed', 'Red', 'Blue'], ['Color: c', 'new', '', 'Green']]);
  assert.deepEqual([same, aside.map((one) => one.name)], [{ stars: 1 }, ['Color: z']]);
  const old = { ...head, stars: { starred: ['/w/a'], order: [] } };
  assert.deepEqual(read(old).parts.stars.colors, []);
  const odd = read({ ...head, stars: { ...old.stars, colors: [{ folder: '/w/a', color: 'mauve' }, { folder: '../x', color: 'red' }] } });
  assert.deepEqual([odd.parts.stars.colors, odd.unusable.length], [[], 2]);
  assert.match(refusal({ ...head, stars: { ...old.stars, colors: ['red'] } }), /“Stars/);
});

test('two prompts of one name are two, and each is compared once', () => {
  const rows = { prompts: [prompt('P', 'one'), { ...prompt('P', 'two'), id: 'second' }] };
  const { items, same } = compare({ prompts: [{ name: 'P', text: 'two' }, { name: 'P', text: 'other' }, { name: 'P', text: 'third' }] }, rows);
  assert.deepEqual(same, { prompts: 1 });
  assert.deepEqual(items.map((item) => [item.state, item.here, item.there]), [['changed', 'one', 'other'], ['new', '', 'third']]);
});

test('a key that another action has here goes to the one of the file, and two that change places both get theirs', () => {
  const change = (keys, appKeys, only) => {
    const rows = { ...empty(), settings: appKeys ? { appKeys } : {} };
    const { items } = compare({ keys }, rows);
    return changesFor(items.filter((item) => !only || only.includes(item.id)), { rows, mac: false, platform: 'linux' });
  };
  const [took] = change({ grid: 'Ctrl+Shift+KeyP' });
  assert.deepEqual(took.to.value, { switcher: '', grid: 'Ctrl+Shift+KeyP' });
  const swap = { grid: 'Ctrl+Shift+KeyP', switcher: 'Ctrl+Shift+KeyG' };
  assert.deepEqual(change(swap)[0].to.value, swap);
  assert.deepEqual(change(swap, null, ['keys:grid'])[0].to.value, { switcher: '', grid: 'Ctrl+Shift+KeyP' });
  assert.deepEqual(change({ grid: 'Ctrl+Shift+KeyG' }, { grid: '', later: 'x' })[0].to.value, { later: 'x' }, 'the default is no change, and what is not known stays');
});

test('a key that works everywhere and cannot do so here leaves the one that is here', () => {
  const rows = { settings: { global: { everywhereKey: 'Ctrl+Alt+J' } } };
  const why = (everywhereKey, more, keys) => compare({ settings: { everywhereKey }, ...(keys ? { keys } : {}) }, rows, {}, more).aside.map((one) => one.why).join();
  assert.match(why('Shift+Cmd+J'), /no Cmd key/);
  assert.match(why('Ctrl+Option+J'), /no Option key/);
  assert.match(why('Ctrl+Super+J', { platform: 'win32' }), /Windows keeps/);
  assert.match(why('Shift+Ctrl+P'), /of Switchboard has the key/);
  assert.match(why('Ctrl+Alt+K', {}, { grid: 'Ctrl+Alt+KeyK' }), /of Switchboard has the key/, 'one that the file brings');
  assert.deepEqual([why('Ctrl+Alt+K'), why(''), why('Ctrl+Cmd+K', { mac: true, platform: 'darwin' })], ['', '', '']);
  assert.match(compare({ settings: { answerKey: 'Shift+Ctrl+P' } }, rows, {}).aside.map((one) => one.why).join(), /of Switchboard has the key/, 'the key of the small window too');
});

test('the order of the file goes over the folders it has, the others keep their place, and a group stays together', () => {
  assert.deepEqual(arranged(['a', 'x', 'b', 'c'], ['c', 'a', 'n'], []), ['c', 'x', 'b', 'a', 'n']);
  assert.deepEqual(arranged(['a', 'x', 'b', 'c'], ['c', 'a'], [{ folders: ['a', 'x'] }]), ['c', 'x', 'a', 'b']);
  assert.deepEqual(arranged(['C:\\A', 'c:\\a', 'C:\\b'], ['C:\\b', 'C:\\A'], []), ['C:\\b', 'c:\\a', 'C:\\A'], 'one folder in two spellings');
});

test('folders: the same path, the same name below another root, one beside a known one; never a server that only the file names', async (t) => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-carry-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const at = (...parts) => path.join(dir, ...parts);
  for (const one of ['w/apps/site', 'w/old/site', 'w/apps/api', 'w/apps/unlisted', 'w/a/two', 'w/b/two']) fs.mkdirSync(at(one), { recursive: true });
  const known = [at('w/apps/site'), at('w/old/site'), at('w/apps/api'), at('w/a/two'), at('w/b/two'), at('w/gone/lost')];
  const found = await guessFolders(['D:\\Code\\apps\\site', 'D:\\Code\\apps\\api', 'D:\\Code\\unlisted', 'D:\\Code\\two', 'D:\\Code\\lost', 'D:\\nowhere'], { from: 'win32', known, platform: process.platform === 'win32' ? 'win32' : 'linux' });
  assert.deepEqual(Object.fromEntries([...found].map(([key, { here, how }]) => [key.split('/').pop(), [here, how]])),
    { site: [at('w/apps/site'), 'guess'], api: [at('w/apps/api'), 'guess'], unlisted: [at('w/apps/unlisted'), 'guess'] }, 'two alike are no guess, and one that is gone is none');

  const looked = [];
  const fsp = { stat: async (one) => { looked.push(one); return { isDirectory: () => true }; }, readdir: async (one) => { looked.push(one); return []; } };
  const win = await guessFolders(['C:\\w\\a', '\\\\evil\\share\\x', '//evil/share/y', '\\\\ours\\share\\z'], { from: 'win32', known: ['\\\\ours\\share\\z'], platform: 'win32', fsp });
  assert.deepEqual([...win.values()].map((one) => one.here), ['C:\\w\\a', '\\\\ours\\share\\z']);
  assert.ok(!looked.some((one) => /evil/.test(one)), String(looked));
  const never = { stat: () => new Promise(() => {}), readdir: () => new Promise(() => {}) };
  const waits = quickWaits(t, [2000]);
  assert.equal((await guessFolders(['/w/a'], { from: 'linux', known: ['/w/b/a'], platform: 'linux', fsp: never })).size, 0, 'a drive that does not answer');
  assert.ok(waits.length > 0, 'it had its two seconds');
});

test('a file of 100 MB is refused before it is read, and a file is written whole or stays', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-carry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'big.json');
  fs.writeFileSync(file, '');
  fs.truncateSync(file, 100 * 1024 * 1024);
  await assert.rejects(readText(file), /100 MB. A settings file has at most 10 MB/);
  fs.writeFileSync(file, 'old');
  const broken = { ...fs.promises, rename: async () => { throw new Error('held'); } };
  await assert.rejects(writeText(file, 'new', broken), /held/);
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readdirSync(dir)], ['old', ['big.json']]);
  let tries = 0;
  const held = { ...fs.promises, rename: async (...args) => { if (++tries < 3) throw Object.assign(new Error('in use'), { code: 'EPERM' }); return fs.promises.rename(...args); } };
  await writeText(file, 'later', held);
  assert.deepEqual([fs.readFileSync(file, 'utf8'), tries], ['later', 3], 'a scanner has the old file open for a moment');
  const full = { ...fs.promises, writeFile: async (to) => { fs.writeFileSync(to, 'ha'); throw Object.assign(new Error('no space'), { code: 'ENOSPC' }); } };
  await assert.rejects(writeText(file, 'half', full), /no space/);
  assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readdirSync(dir)], ['later', ['big.json']], 'the disk is full');
  await writeText(file, 'new');
  assert.equal(await readText(file), 'new');
  assert.ok(MAX_BYTES < 100 * 1024 * 1024);
});

// --- The calls of the page, with the real database ---

const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
const host = createThreadHost({ execPath: require('electron'), cwd: ROOT, env });
async function inDb(t, body) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-carry-')));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const r = await host.run({ env: { ...env, SWITCHBOARD_DATA_DIR: dir }, code: `
    const [fs, path] = [require('fs'), require('path')];
    const at = (file) => path.join(${JSON.stringify(ROOT)}, file);
    const dir = ${JSON.stringify(dir)};
    const db = require(at('db.js'));
    const tasks = require(at('projects.js'));
    const log = { info() {}, warn() {}, error(...all) { process.stderr.write(all.map((one) => one?.stack || one).join(' ')); } };
    tasks.init({ isHarnessId: (id) => id === 'claude', log, db });
    const sent = [];
    let call, choose, shells = async () => [{ id: 'bash' }];
    require(at('settings-carry.js')).registerSettingsCarry({
      ipcMain: { handle: (_name, run) => { call = (...args) => run({ sender: { id: 1, once() {} } }, ...args); } }, log, defaults: ${JSON.stringify(defaults)}, appVersion: '1', scratch: dir, store: db, tasks,
      dialog: { showOpenDialog: async () => ({ filePaths: [choose] }), showSaveDialog: async () => ({ filePath: choose }) }, registry: { windowOf() {}, broadcast: (...args) => sent.push(args) },
      shells: () => shells(), globalSettingsSaved: (...args) => sent.push(['global', ...args]), listsChanged: () => sent.push(['lists']),
    });
    const put = (content) => { choose = path.join(dir, 'file.json'); fs.writeFileSync(choose, typeof content === 'string' ? content : JSON.stringify({ ...${JSON.stringify(head)}, platform: process.platform, ...content })); };
    const folder = (name) => { const whole = path.join(dir, name); fs.mkdirSync(whole, { recursive: true }); return whole; };
    const state = () => { const { settings, ...rest } = db.carryRows(); return JSON.stringify([settings, rest], (_key, one) => (one && typeof one === 'object' && !Array.isArray(one) ? Object.fromEntries(Object.entries(one).sort()) : one)); };
    const foldersOf = (seen) => Object.fromEntries(seen.folders.map((one) => [one.path, one.here]));
    const importAll = (seen) => call('import', seen.token, foldersOf(seen), seen.items.map((item) => item.id), seen.state);
    (async () => { ${body} })().then((out) => { process.stdout.write('OUT' + JSON.stringify(out) + '\\n'); db.closeDb(); }, (err) => { process.stderr.write(err.stack); process.exit(1); });` });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(/^OUT(.*)$/m.exec(r.stdout)[1]);
}

const SEEDED = `
  const a = folder('here/a'), b = folder('here/b');
  const made = '2026-01-01T00:00:00.000Z';
  db.setSetting('global', { look: 'dark', chrome: true, windowLayout: 7 });
  db.setSetting('folderGroups', { v: 1, groups: [{ id: 'g', name: 'Apps', folders: [a], folded: true }] });
  db.setSetting('sidebarProjectOrder', { v: 1, order: [b, a] });
  db.insertProject({ id: 'p', name: 'P', slug: 'p', root: b, created: made, modified: made });
  db.putSavedPrompts([{ id: 'q', name: 'Q', text: 'old', sortOrder: 4, created: made, modified: made }]);
  db.insertSchedule({ id: 's', name: 'S', cwd: a, prompt: 'old', every: 'hour', atMinute: 0, created: made });
  const there = (name) => path.join(dir, 'there', name);
  put({ looks: { look: 'light' }, settings: { chrome: false }, keys: { grid: 'Ctrl+Shift+KeyP' }, prompts: [{ name: 'Q', text: 'new' }, { name: 'N', text: 'n', folder: there('a') }],
    groups: [{ name: 'Apps', folders: [there('a'), there('b')] }], stars: { starred: [there('b')], order: [there('a'), there('b')], colors: [{ folder: there('a'), color: 'blue' }] }, folders: [{ folder: there('a'), settings: { permissionMode: 'skip' } }],
    schedules: [{ name: 'S', folder: there('a'), prompt: 'new', every: 'hour', atMinute: 0 }, { name: 'In P', folder: there('b'), project: there('b'), prompt: 'x', every: 'day', atHour: 3, options: { claude: { permissionMode: 'bypassPermissions' } } }] });
  const before = state();
`;

test('an import writes what is ticked and tells the windows, tasks are off, and Undo puts everything back', async (t) => {
  const out = await inDb(t, `${SEEDED}
    const seen = await call('open');
    const looked = state() === before;
    const result = await importAll(seen);
    const { a: _, ...rows } = { a, global: db.getSetting('global'), folderSettings: db.getSetting('project:' + a), keys: db.getSetting('appKeys'), groups: db.getSetting('folderGroups').groups, order: db.getSetting('sidebarProjectOrder').order.map((one) => path.basename(one)),
      stars: db.getSetting('starredProjects').map((one) => path.basename(one)), colors: db.getSetting('folderColors').map((one) => [path.basename(one.folder), one.color]), prompts: db.listSavedPrompts().map((one) => [one.name, one.text, one.sortOrder]), schedules: db.listSchedules().map((one) => [one.name, one.prompt, one.enabled, one.projectId]) };
    rows.groups = rows.groups.map((group) => [group.name, group.folded, group.folders.map((one) => path.basename(one))]);
    const first = sent[1].slice(2);
    const told = sent.splice(0).map(([name]) => name);
    const info = await call('undo-info');
    const undone = await call('undo');
    return { items: seen.items.length, risky: seen.items.filter((item) => item.risk).map((item) => item.name), looked, result, rows, told, info, undone, back: state() === before, again: await call('undo'), toldBack: sent.map(([name]) => name), look: sent[0], folder: [first, sent[1].slice(2)] };`);
  assert.equal(out.looked, true, 'to compare writes nothing');
  assert.deepEqual(out.result, { imported: out.items, tasks: 2 });
  assert.deepEqual(out.risky, ['a: Permission mode', 'In P (P)']);
  assert.deepEqual(out.rows, {
    global: { look: 'light', windowLayout: 7 }, folderSettings: { permissionMode: null, dangerouslySkipPermissions: true }, keys: { switcher: '', grid: 'Ctrl+Shift+KeyP' },
    groups: [['Apps', true, ['a', 'b']]], order: ['a', 'b'], stars: ['b'], colors: [['a', 'blue']], prompts: [['Q', 'new', 4], ['N', 'n', 5]], schedules: [['S', 'new', 0, null], ['In P', 'x', 0, 'p']],
  });
  const all = ['global', 'folder-settings-changed', 'app-keys-changed', 'project-order', 'project-stars', 'folder-colors', 'folder-groups', 'saved-prompts-changed', 'lists'];
  assert.deepEqual(out.told, all);
  assert.equal(out.info.count, out.items);
  assert.equal(out.undone.left, 0);
  assert.equal(out.back, true);
  assert.deepEqual(out.toldBack, all);
  assert.deepEqual(out.look[1], { chrome: true, look: 'dark' });
  assert.deepEqual(out.folder, [[{ permissionMode: null, dangerouslySkipPermissions: true }, []], [{}, ['dangerouslySkipPermissions', 'permissionMode']]], 'a page with the settings of the folder shows them');
  assert.match(out.again.error, /no import to undo/);
});

test('Undo leaves alone what was changed since, and a run of a task is no change', async (t) => {
  const out = await inDb(t, `${SEEDED}
    await importAll(await call('open'));
    db.mergeSetting('global', { look: 'system' });
    db.putSavedPrompts([{ ...db.listSavedPrompts()[0], text: 'mine' }]);
    db.recordScheduleRun('s', 'session', made);
    const undone = await call('undo');
    return { undone: undone.left, global: db.getSetting('global'), prompts: db.listSavedPrompts().map((one) => one.text), task: db.getSchedule('s') };`);
  assert.equal(out.undone, 2);
  assert.deepEqual(out.global, { chrome: true, look: 'system', windowLayout: 7 });
  assert.deepEqual(out.prompts, ['mine']);
  assert.deepEqual([out.task.prompt, out.task.enabled, out.task.lastSessionId], ['old', 1, 'session']);
});

test('a task that Undo turns on again does not run at once for the time it was off', async (t) => {
  const out = await inDb(t, `${SEEDED}
    const { missedRun } = require(at('public/schedule-time.js'));
    const later = Date.now() + 1000;
    db.updateSchedule('s', { catchUp: 1, lastRunAt: new Date(Date.now() - 3 * 3600e3).toISOString() });
    put({ schedules: [{ name: 'S', folder: a, prompt: 'new', every: 'hour', atMinute: new Date(later + 30 * 60e3).getMinutes() }] });
    db.updateSchedule('s', { atMinute: new Date(later + 30 * 60e3).getMinutes() });
    await importAll(await call('open'));
    const off = db.getSchedule('s').enabled;
    const undone = await call('undo');
    const task = db.getSchedule('s');
    return { off, undone, on: task.enabled, catchUp: task.catchUp, prompt: task.prompt, missed: missedRun(task, later) };`);
  assert.deepEqual(out, { off: 0, undone: { back: 1, left: 0 }, on: 1, catchUp: 1, prompt: 'old', missed: false });
});

test('what was written is said to be, also when the windows cannot be told', async (t) => {
  const out = await inDb(t, `${SEEDED}
    const seen = await call('open');
    const { carryWrite, carryRows } = db;
    // The next read after the write fails.
    db.carryWrite = (...args) => { const done = carryWrite(...args); db.carryRows = () => { throw new Error('busy'); }; return done; };
    process.stderr.write = () => true;
    const result = await importAll(seen);
    db.carryRows = carryRows;
    return { result, look: db.getSetting('global').look };`);
  assert.equal(out.look, 'light');
  assert.equal(out.result.error, undefined);
  assert.ok(out.result.imported > 5);
});

test('nothing is half done: a write that fails, a change here meanwhile, a folder that is not there, a file that is closed', async (t) => {
  const out = await inDb(t, `${SEEDED}
    const Database = require(at('node_modules/better-sqlite3'));
    const other = new Database(path.join(dir, 'switchboard.db'));
    other.exec("CREATE TRIGGER stop BEFORE INSERT ON schedules BEGIN SELECT RAISE(ABORT, 'stopped here'); END");
    let seen = await call('open');
    const failed = await importAll(seen);
    const same = state() === before && !sent.length && await call('undo-info') === null;
    other.exec('DROP TRIGGER stop'); other.close();
    db.mergeSetting('global', { chrome: false, look: 'system' });
    const changed = await importAll(seen);
    const key = Object.keys(foldersOf(seen))[0];
    const wrong = await call('compare', seen.token, { ...foldersOf(seen), [key]: path.join(dir, 'none') });
    const left = await call('compare', seen.token, {});
    const nothing = await call('import', seen.token, {}, [], left.state);
    await call('close', seen.token);
    const closed = await importAll(seen);
    put('{"app":'); const broken = await call('open');
    return { failed: failed.error, same, changed: changed.changed, look: changed.items.find((item) => item.id === 'looks:look').here, wrong: Object.values(wrong.wrong), aside: left.aside.length, parts: left.items.map((item) => item.part), nothing: nothing.error, closed: closed.error, broken: broken.error, end: db.getSetting('global').look };`);
  assert.match(out.failed, /stopped here/);
  assert.equal(out.same, true);
  assert.deepEqual([out.changed, out.look, out.end], [true, 'As the system says', 'system'], 'it is shown again before anything is written');
  assert.deepEqual(out.wrong, ['There is no folder at this path.']);
  assert.ok(out.aside >= 5);
  assert.deepEqual([...new Set(out.parts)], ['looks', 'keys', 'prompts']);
  assert.match(out.nothing, /Nothing is ticked/);
  assert.match(out.closed, /not open any more/);
  assert.match(out.broken, /broken/);
});

test('an export is a file that this app reads, and it asks where first', async (t) => {
  const out = await inDb(t, `${SEEDED}
    choose = path.join(dir, 'out.json');
    const { parts, never } = await call('contents');
    const none = await call('export', ['nothing']);
    const written = await call('export', parts.map((part) => part.id));
    const seen = await call('open');
    return { counts: Object.fromEntries(parts.map((part) => [part.id, part.count])), never: never.length, none: none.error, name: written.name, items: seen.items, aside: seen.aside, lines: fs.readFileSync(choose, 'utf8').split('\\n').length };`);
  assert.deepEqual([out.counts.prompts, out.counts.groups, out.counts.stars, out.counts.schedules], [1, 1, 2, 1]);
  assert.ok(out.never >= 5);
  assert.match(out.none, /at least one/);
  assert.equal(out.name, 'out.json');
  assert.deepEqual([out.items, out.aside], [[], []], 'nothing is different where it was made');
  assert.ok(out.lines > 40, 'a person can read it');
});

test('an export says that the settings have a path in them, when they have one', async (t) => {
  const out = await inDb(t, `
    const said = async (global) => { db.setSetting('global', global); return (await call('contents')).parts.filter((part) => part.paths).map((part) => part.id).includes('settings'); };
    return [await said({}), await said({ preLaunchCmd: 'aws-vault exec me --' }), await said({ addDirs: '/home/me/lib' }), await said({ preLaunchCmd: 'C:\\\\Users\\\\me\\\\run.cmd' }), await said({ preLaunchCmd: 'sh ~/run.sh' })];`);
  assert.deepEqual(out, [false, false, true, true, true]);
});

test('the page: what is ticked at first, and what is said', () => {
  const { tickedAtFirst, sumUp, undoneText } = require('../public/settings-carry');
  const items = [{ id: 'a', state: 'new', risk: '' }, { id: 'b', state: 'changed', risk: 'skips' }];
  assert.deepEqual([...tickedAtFirst(items)], ['a']);
  assert.equal(sumUp(items, 3), '1 new, 1 changed, 3 the same');
  assert.equal(sumUp([], 0), 'nothing in the file');
  assert.match(undoneText({ left: 0 }), /as it was before/);
  assert.match(undoneText({ left: 1 }), /1 thing was changed again since, and left as it is/);
});

test('the page: Undo is there after an import and gone after an Undo, also in a form that is not made anew', async () => {
  const vm = require('node:vm');
  const el = () => ({ textContent: '', disabled: true, attrs: {}, on: {}, addEventListener(type, run) { this.on[type] = run; }, getAttribute(name) { return this.attrs[name] ?? null; }, setAttribute(name, value) { this.attrs[name] = value; }, removeAttribute(name) { delete this.attrs[name]; } });
  const parts = Object.fromEntries(['says', 'export', 'import', 'undo', 'undo-text'].map((id) => [`sv-carry-${id}`, el()]));
  let info = { file: 'a.json', at: '2026-01-01T00:00:00.000Z' };
  const window = { api: { settingsCarry: async (action) => { if (action === 'undo-info') return info; info = null; return { back: 1, left: 0 }; } } };
  vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'public', 'settings-carry.js'), 'utf8'), { window, document: { getElementById: (id) => parts[id] }, showStatusNote() {}, clearStatusNote() {}, requestAnimationFrame() {} });
  const settled = () => new Promise((resolve) => { setImmediate(resolve); });
  window.SettingsCarry.attach({ querySelector: (id) => parts[id.slice(1)] }, { reload: async () => {} });
  await settled();
  const [back, about] = [parts['sv-carry-undo'], parts['sv-carry-undo-text']];
  assert.equal(back.disabled, false);
  assert.match(about.textContent, /before a\.json/);
  await back.on.click();
  await settled();
  assert.equal(back.disabled, true);
  assert.match(about.textContent, /no import to undo/);
});

test('main.js gives it what it needs', () => {
  let deps = null;
  load(cut('main.js', "require('./settings-carry').registerSettingsCarry({", '/**\n * Which shell profile'), { file: 'main.js', globals: {
    require: () => ({ registerSettingsCarry: (given) => { deps = given; } }), ipcMain: 1, rememberingDialogs: 1, registry: 1, log: 1, SETTING_DEFAULTS: 1, app: { getVersion: () => '1' }, scratchPath: () => '/s',
    dbModule: 1, projects: 1, refreshShellProfiles: 1, globalSettingsSaved: 1, notifyRendererProjectsChanged: () => 'told', folderAccess: { fsp: 1 },
  } });
  assert.deepEqual(Object.keys(deps).sort(), ['appVersion', 'defaults', 'dialog', 'fsp', 'globalSettingsSaved', 'ipcMain', 'listsChanged', 'log', 'registry', 'scratch', 'shells', 'store', 'tasks']);
  assert.equal(deps.listsChanged(), 'told');
});
