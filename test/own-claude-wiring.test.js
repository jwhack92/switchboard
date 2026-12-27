'use strict';
// main.js hands the texts of the cards, the points of compaction and what they cost everything they live from.
// The modules have their own tests; without a line looked at here they would stay silent, and those stay green.

const test = require('node:test');
const assert = require('node:assert/strict');
const { cut, load, peek } = require('../test-support/source-cut');

const BLOCK = cut('main.js', '// --- What Claude Code costs that the app runs for itself ---', '// --- A question to the knowledge base (ask-notes-ipc.js) ---');

function boot() {
  const h = { given: {}, on: {}, kept: new Map(), told: [], settings: {}, planned: null, halted: false, window: { isVisible: () => true, isMinimized: () => false }, sessions: new Map(), calls: [], facts: [] };
  const made = (name, methods) => (options) => { h.given[name] = options; return Object.fromEntries(methods.map((one) => [one, (...args) => h.calls.push([name, one, ...args])])); };
  const stubs = {
    './card-texts': { createCardTexts: made('texts', ['registerIpc', 'seen', 'shutdown', 'askOther', 'isOn', 'kept']) },
    './folder-texts': { createFolderTexts: made('folders', ['registerIpc']), newestHandoff: (...args) => args },
    './claude-once': { createOnce: made('once', []) },
    './compact-points': { createCompactPoints: made('points', ['registerIpc', 'shutdown']) },
    './own-use': { createOwnUse: made('use', ['registerIpc', 'note']) },
    './own-claude': require('../own-claude'),
  };
  h.context = load(BLOCK, {
    file: 'main.js',
    globals: {
      require: (name) => stubs[name], cardTexts: null, log: {}, ipcMain: {}, path: require('path'), DB_DIR: 'data', HANDOFFS_DIR: 'handoffs', getCachedSession: (id) => (id === 'a' ? { folder: 'slug-a' } : null), CLAUDE_DIR: 'claude', CTX_ID_RE: /^\w+$/, claudeCtxDir: () => 'ctx',
      fs: { promises: { readFile: async (file) => { h.facts.push(file); return '{"context_window_size":200000}'; }, mkdir: async (dir) => h.facts.push(dir) } },
      getSetting: (key) => h.kept.get(key), setSetting: (key, value) => h.kept.set(key, value), settingsNow: () => h.settings, titleOf: (id) => id,
      registry: { windowById: () => h.window, broadcast: (...args) => h.told.push(args) }, activeSessions: h.sessions, sessionSignals: { entry: (id) => `entry of ${id}` },
      sessionFiles: { standing: (id) => `words of ${id}`, compactFacts: (...args) => args }, planUse: { isUsedUp: (model) => h.isUsedUp === model },
      driverStore: { isHalted: () => ({ halted: h.halted }), paths: () => ({ dir: 'registry' }) }, custody: {}, speechIpc: { resolveClaudeBin: () => 'claude' }, planHelper: null, cleanPtyEnv: {},
      app: { on: (name, fn) => (h.on[name] ||= []).push(fn) },
    },
  });
  return h;
}

test('the texts know the words, the state, the limits, the windows and the settings', async () => {
  const h = boot();
  const { texts, once } = h.given;
  assert.deepEqual([texts.entryOf('a'), texts.standing('a'), texts.titleOf('a')], ['entry of a', 'words of a', 'a']);
  h.settings = { cardTexts: false, cardTextModel: 'large' };
  assert.deepEqual({ ...texts.settings() }, { isOn: false, model: 'large' });
  h.isUsedUp = 'large';
  assert.deepEqual([texts.isLimited('small'), texts.isLimited('large')], [false, true], 'the limits of the model that writes them');
  h.halted = true;
  assert.deepEqual([texts.haltedNow(), once.haltedNow()], [true, true]);
  assert.equal(texts.isSeen(1), true);
  h.window.isMinimized = () => true;
  assert.equal(texts.isSeen(1), false);
  h.window = null;
  assert.equal(texts.isSeen(1), false);
  texts.save([1]);
  assert.deepEqual(texts.load(), [1]);
  assert.match(await once.folder(), /empty$/);
});

test('the text of a folder has the same words, the switch of the cards, and is kept apart from theirs', () => {
  const h = boot();
  const { folders } = h.given;
  assert.deepEqual([folders.standing('a'), folders.titleOf('a'), folders.slugOf('a'), folders.slugOf('b'), folders.handoff('slug-a')], ['words of a', 'a', 'slug-a', '', ['handoffs', 'slug-a']]);
  folders.isOn();
  folders.askOther({ message: 'm' });
  assert.deepEqual(h.calls.slice(-2), [['texts', 'isOn'], ['texts', 'askOther', { message: 'm' }]]);
  h.given.texts.save([1]);
  folders.save([2]);
  assert.deepEqual([h.given.texts.load(), folders.load()], [[1], [2]]);
});

test('each run is written down for its purpose', () => {
  const h = boot();
  const spent = { model: 'small', usd: 1 };
  h.given.once.used(spent);
  h.settings = { cardTextModel: 'large' };
  h.given.once.used(null);
  assert.deepEqual(h.calls.filter(([name, method]) => name === 'use' && method === 'note').map(([, , ...args]) => args), [['cards', 'small', spent], ['cards', 'large', null]]);
  for (const [from, to, purpose] of [['speechIpc.init({', '// --- What Claude Code costs', 'speech'], ['const askNotes = registerAskNotes({', "app.on('before-quit', (e) => { if (!e.defaultPrevented) askNotes.shutdown(); });", 'notes']]) {
    const noted = [];
    const used = /used: (\(spent\) => .*),\n/.exec(cut('main.js', from, to).replaceAll('\r', ''))[1];
    peek(load('', { file: 'main.js', globals: { ownUse: { note: (...args) => noted.push(args) } } }), used)(spent);
    assert.deepEqual([noted[0][0], noted[0][2]], [purpose, spent]);
  }
});

test('what was added to the cost is told to all windows, and the page can hear it', () => {
  const h = boot();
  h.given.use.onChange({ today: 1 });
  assert.deepEqual(h.told, [['own-use-changed', { today: 1 }]]);
  const preload = require('fs').readFileSync(require('path').join(__dirname, '..', 'preload.js'), 'utf8');
  assert.match(preload, /onOwnUseChanged: \(callback\) => ipcRenderer\.on\('own-use-changed', \(_event, sums\) => callback\(sums\)\)/);
});

test('a window that is seen again and the end of the app are told, and the size of a window is read', async () => {
  const h = boot();
  const heard = [];
  h.on['browser-window-created'][0](null, { on: (name, fn) => { heard.push(name); fn(); } });
  assert.deepEqual(heard, ['show', 'restore', 'maximize']);
  for (const quit of h.on['before-quit']) quit({ defaultPrevented: true });
  for (const quit of h.on['before-quit']) quit({ defaultPrevented: false });
  assert.deepEqual(h.calls.map(([name, method]) => `${name} ${method}`), ['use registerIpc', 'texts registerIpc', 'folders registerIpc', 'points registerIpc', 'texts seen', 'texts seen', 'texts seen', 'texts shutdown', 'points shutdown']);
  assert.deepEqual([await h.given.points.windowSize('a'), await h.given.points.windowSize('../a'), h.given.points.readFacts('a', 1)], [200000, 0, ['a', 1]]);
});

test('every signal, every line of a transcript and every saved setting come to them', () => {
  const calls = [];
  const all = (name) => new Proxy({}, { get: (_target, method) => (...args) => { calls.push([name, method, ...args]); return []; } });
  const names = ['registry', 'taskbar', 'sessionSignals', 'sessionOutside', 'keepAwake', 'sessionFiles', 'agentsPage', 'scheduleRuns', 'whileAway', 'keptSessions', 'planUse', 'nextMessages', 'pullChecks', 'cardTexts', 'compactPoints',
    'workflowScanner', 'tokenUsage', 'sessionWork', 'sessionKeep', 'sessionTasks', 'sessionModel', 'searchStore', 'sessionLinks', 'mainStall', 'appLook', 'fromAnywhere', 'linkAgain', 'memoryIndex'];
  const globals = { ...Object.fromEntries(names.map((name) => [name, all(name)])), activeSessions: new Map(), log: {}, PROJECTS_DIR: 'p', SETTING_DEFAULTS: {}, isOwnSetting: () => false };
  let options = null;
  load(`const createSessionSignals = (options) => { made(options); return { snapshot() {} }; };\n${cut('main.js', 'const sessionSignals = createSessionSignals({', '// Sessions set aside until later.')}`,
    { file: 'main.js', globals: { ...globals, sessionSignals: undefined, cliStatus: {}, made: (one) => { options = one; } } });
  options.onChange('a', { busy: true });
  assert.deepEqual(calls.filter(([name]) => name === 'cardTexts'), [['cardTexts', 'signals', 'a', { busy: true }]]);
  calls.length = 0;
  const { globalSettingsSaved } = load(cut('main.js', 'function globalSettingsSaved(now, value) {', '// --- IPC: project order ---'), { file: 'main.js', globals: { ...globals, ipcMain: all('ipc') } });
  globalSettingsSaved({ cardTexts: false }, {});
  assert.deepEqual(calls.filter(([name]) => name === 'cardTexts'), [['cardTexts', 'settingsSaved', { cardTexts: false }]]);
  calls.length = 0;
  let watch = null;
  load(`${cut('main.js', 'function startProjectsWatcher() {', '// --- IPC: app version ---')}\nstartProjectsWatcher();`,
    { file: 'main.js', globals: { ...globals, projectsWatcher: null, watchProjects: (one) => { watch = one; return {}; }, ipcMain: all('ipc') } });
  watch.noteTranscript('p/a.jsonl');
  assert.deepEqual(calls.filter(([name]) => name === 'cardTexts' || name === 'compactPoints'), [['cardTexts', 'noteTranscript', 'p/a.jsonl'], ['compactPoints', 'noteTranscript', 'p/a.jsonl']]);
});
