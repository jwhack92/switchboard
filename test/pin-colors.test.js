'use strict';
// The color of a pinned session and of a folder: what is kept (pin-colors.js), what
// shows it (public/pin-colors.js), and that it can be seen in both looks.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createThreadHost } = require('../test-support/thread-host');
const { load } = require('../test-support/source-cut');
const { dark, light } = require('../test-support/colors');
const { createFolderColors, registerPinColors } = require('../pin-colors');
const { samePathKey, repositoryOf } = require('../public/worktree-groups');
const Pin = require('../public/pin-colors');
const M = require('../public/sidebar-menu');

const ROOT = path.join(__dirname, '..');
const plain = (value) => JSON.parse(JSON.stringify(value));

function store(platform) {
  const rows = {}, sent = [];
  return { rows, sent, colors: createFolderColors({ platform, getSetting: (key) => rows[key], setSetting: (key, value) => { rows[key] = value; }, broadcast: (...args) => sent.push(args) }) };
}

test('a folder has one color, however it is written, and the windows hear of a change once', () => {
  const { rows, sent, colors } = store('win32');
  colors.set('C:\\Work\\Harbor', 'red');
  colors.set('c:/work/harbor/', 'blue');
  assert.deepEqual(colors.get(), [{ folder: 'c:/work/harbor/', color: 'blue' }]);
  colors.set('c:/work/harbor/', 'blue');
  assert.equal(sent.length, 2);
  colors.set('C:\\Work\\Harbor', 'url(x)');
  assert.deepEqual(colors.get(), [], 'what is no color is none');
  rows.folderColors = [{ folder: '/a', color: 'mauve' }, null, { color: 'red' }, { folder: '/b', color: 'red', more: 1 }];
  assert.deepEqual(colors.get(), [{ folder: '/b', color: 'red' }]);
  rows.folderColors = 'broken';
  assert.deepEqual(colors.set(null, 'red'), []);
});

test('one that the user made is kept too, and nothing that could be more than a color', () => {
  const { colors } = store('win32');
  colors.set('C:\\w', '#12ab34');
  assert.deepEqual(colors.get(), [{ folder: 'C:\\w', color: '#12ab34' }]);
  for (const bad of ['#12AB34', '#12a', '#12ab34;x', 'red;', '#12ab3g', ['#12ab34'], {}]) assert.equal(Pin.cleanColor(bad), null, String(bad));
  assert.match(Pin.cssOf('#12ab34'), /^oklch\(from #12ab34 clamp\(/);
  assert.equal(Pin.cssOf('teal'), 'var(--c-pin-teal)');
});

test('on Linux two folders that differ in capitals are two', () => {
  const { colors } = store('linux');
  colors.set('/w/a', 'red'); colors.set('/w/A', 'green');
  assert.equal(colors.get().length, 2);
});

test('main keeps the color of a session, tells the windows, and says when it could not', () => {
  const handlers = {}, kept = [];
  let told = 0, broken = false;
  registerPinColors({
    ipcMain: { handle: (name, fn) => { handlers[name] = fn; } }, log: { error() {} }, broadcast() {}, changed: () => { told++; },
    db: { getSetting: () => null, setSetting: () => { throw new Error('disk full'); }, setColor: (...args) => { if (broken) throw new Error('disk full'); kept.push(args); } },
  });
  const set = handlers['set-session-color'];
  assert.deepEqual([set({}, 's', 'mauve'), set({}, 's', 'blue')], [{ ok: true }, { ok: true }]);
  assert.deepEqual(kept, [['s', null], ['s', 'blue']]);
  assert.equal(set({}, null, 'blue').ok, false);
  broken = true;
  assert.deepEqual(set({}, 's', 'blue'), { ok: false, error: 'disk full' });
  assert.equal(told, 2);
  assert.deepEqual(handlers['set-folder-color']({}, '/w', 'blue'), { ok: false, error: 'disk full' });
});

test('the pin takes its color along to the new id; a new id with a pin of its own keeps its own', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-pin-colors-'));
  const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_DATA_DIR: dir };
  try {
    const r = await createThreadHost({ execPath: require('electron'), cwd: ROOT, env }).run({ env, code: `
      const db = require(${JSON.stringify(path.join(ROOT, 'db.js'))});
      const pin = (id, color) => { db.toggleStar(id); db.setColor(id, color); };
      pin('a', 'red'); db.copyStar('a', 'a2');
      pin('b', 'red'); pin('b2', 'blue'); db.copyStar('b', 'b2');
      db.toggleStar('c'); db.setColor('c2', 'green'); db.copyStar('c', 'c2');
      db.setColor('d', 'red'); db.copyStar('d', 'd2');
      pin('e', 'gray'); db.toggleStar('e');
      const out = ['a', 'a2', 'b2', 'c2', 'd2', 'e'].map((id) => { const meta = db.getMeta(id); return meta && [meta.starred, meta.color]; });
      db.closeDb(); console.log('OUT' + JSON.stringify(out));` });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(/^OUT(.*)$/m.exec(r.stdout)[1]), [[1, 'red'], [1, 'red'], [1, 'blue'], [1, null], null, [0, 'gray']]);
  } finally { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('a color shows only with a pin, and is named wherever it shows', () => {
  const blue = { starred: 1, color: 'blue' };
  assert.deepEqual([Pin.pinText(blue), Pin.pinText({ starred: 1 }), Pin.pinText({ starred: 1, color: '"><b>' })], ['Pinned, blue', 'Pinned', 'Pinned']);
  assert.deepEqual([Pin.ofSession(blue), Pin.ofSession({ starred: 0, color: 'blue' }), Pin.ofSession(undefined)], ['blue', null, null]);
  assert.deepEqual([Pin.signOf(blue), Pin.signOf({ starred: 0, color: 'blue' })], ['\u{1F535} ', '']);
  assert.equal(new Set(Pin.COLORS.map((color) => color.sign)).size, 16);
});

/** The entries of the menu, those of the grid too. */
const entries = (item) => item.submenu.flatMap((one) => one.dots || [one]);

test('the menu: the sixteen in a grid, none and any other; the one in use is ticked, and a click hands on its id', () => {
  const picked = [], asked = [];
  const item = Pin.menuItem('blue', (id) => picked.push(id), { another: (...args) => asked.push(args) });
  assert.deepEqual([item.label, item.hint], ['Color', 'Blue']);
  assert.deepEqual(entries(item).map((one) => one.label), ['None', 'Red', 'Orange', 'Yellow', 'Green', 'Blue', 'Purple', 'Brown', 'Gray', 'Pink', 'Coral', 'Lime', 'Teal', 'Sky', 'Magenta', 'Olive', 'Indigo', 'Any color\u2026']);
  assert.equal(item.submenu[1].dots.length, 16);
  assert.deepEqual(entries(item).filter((one) => one.checked).map((one) => one.label), ['Blue']);
  entries(item)[0].onClick(); entries(item)[1].onClick();
  entries(item).at(-1).onClick({ left: 5 });
  assert.deepEqual(asked.map(([now, , place]) => [now, place]), [['blue', { left: 5 }]]);
  const own = Pin.menuItem('#12ab34', () => {});
  assert.deepEqual([own.hint, entries(own).filter((one) => one.checked).map((one) => one.label)], ['Own color', ['Any color\u2026']]);
  assert.deepEqual(picked, [null, 'red']);
  assert.deepEqual(entries(Pin.menuItem(null, () => {})).filter((one) => one.checked).map((one) => one.label), ['None']);
  // Where it stands: behind "More", for a session and for a folder.
  const act = new Proxy({}, { get: () => () => {} });
  const more = M.sessionItems({}, { alive: true, starred: true, color: item }, act).find((one) => one.label === 'More').submenu;
  assert.ok(more.includes(item));
  assert.ok(M.headerItems({ sessions: [] }, { color: item, start: {} }).find((one) => one.label === 'More').submenu.includes(item));
});

/** The page's part, with a list of folders from main. */
async function page({ folders = [], ok = true } = {}) {
  const calls = [];
  const element = () => ({
    dataset: {}, attributes: {}, children: [], className: '', title: '', style: { setProperty(name, value) { this[name] = value; }, removeProperty(name) { delete this[name]; } },
    setAttribute(name, value) { this.attributes[name] = value; },
    prepend(el) { this.children.unshift(el); el.remove = () => { this.children.splice(this.children.indexOf(el), 1); }; },
    querySelector() { return this.children.find((el) => el.className === 'pin-color') || null; },
  });
  const listeners = {};
  const terminalHeader = element();
  const sessions = new Map([['s', { sessionId: 's', starred: 1, color: 'red' }], ['t', { sessionId: 't', starred: 0, color: 'red' }]]);
  const context = load(fs.readFileSync(path.join(ROOT, 'public/pin-colors.js'), 'utf8'), { file: 'public/pin-colors.js', globals: {
    window: { api: {
      getFolderColors: async () => folders, onFolderColors: (fn) => { listeners.folders = fn; },
      setSessionColor: async (...args) => { calls.push(args); return ok ? { ok } : { ok, error: 'disk full' }; }, setFolderColor: async (...args) => { calls.push(args); return { ok: true }; },
    } },
    document: { createElement: element }, terminalHeader, samePathKey, repositoryOf, sessionMap: sessions, gridCards: new Map(), projectsLoadedOnce: true,
    refreshSidebar: () => calls.push('drawn'), alertDialog: async (text, { title }) => { calls.push(`${title}. ${text}`); },
  } });
  await new Promise(setImmediate);
  calls.length = 0;
  return { calls, listeners, sessions, element, terminalHeader, pin: context.window.PinColors };
}

test('the color of a project: its folder has it, or for a worktree its repository, and a session can set it', async () => {
  const { pin, calls } = await page({ folders: [{ folder: 'C:\\w\\a', color: '#12ab34' }] });
  assert.deepEqual(['c:/w/a', 'C:\\w\\a\\.claude\\worktrees\\x', 'C:\\w\\b', '', undefined].map(pin.ofFolder), ['#12ab34', '#12ab34', null, null, null]);
  const item = pin.projectItem({ projectPath: 'C:\\w\\a\\.claude\\worktrees\\x' });
  assert.deepEqual([item.label, item.hint], ['Project color', 'Own color']);
  await entries(item).find((one) => one.label === 'Teal').onClick();
  assert.equal(calls[0][1], 'teal');
  assert.equal(samePathKey(calls[0][0]), samePathKey('C:\\w\\a'));
  assert.equal(pin.projectItem({}), null);
});

test('any color: the palette answers once, and the keyboard goes back however it ends', () => {
  const boot = (showPicker) => {
    const gone = [], said = [], on = {}, clicks = [];
    const input = { style: {}, setAttribute() {}, focus() {}, showPicker, remove: () => gone.push('gone'), addEventListener: (type, fn) => { on[type] = fn; } };
    const context = load(fs.readFileSync(path.join(ROOT, 'public/pin-colors.js'), 'utf8'), { file: 'public/pin-colors.js', globals: {
      window: { api: {} }, samePathKey, repositoryOf, console: { warn: (...args) => said.push(args.join(' ')) },
      document: { createElement: () => input, querySelector: () => null, body: { append() {} }, addEventListener: (type, fn) => clicks.push(fn) },
      restoreFocusAfterAppDialog: () => gone.push('back'),
    } });
    const picked = [];
    entries(context.window.PinColors.menuItem('#12ab34', (color) => picked.push(color))).at(-1).onClick({ left: 7, top: 9 });
    return { input, on, gone, said, picked, clicks };
  };
  const one = boot(() => {});
  assert.deepEqual([one.input.value, one.input.style.left, one.input.style.top, one.gone], ['#12ab34', '7px', '9px', []]);
  one.input.value = '#AB34CD';
  one.on.change();
  assert.deepEqual([one.picked, one.gone], [['#ab34cd'], ['gone', 'back']]);
  // Closed with Escape it says nothing. The next key is for the terminal.
  const typed = boot(() => {});
  typed.on.keydown({ key: 'a', stopPropagation() {} });
  assert.deepEqual([typed.picked, typed.gone], [[], ['gone', 'back']]);
  // The browser refuses it without a click of the user.
  const refused = boot(() => { throw new Error('needs a click'); });
  assert.deepEqual([refused.picked, refused.gone, refused.clicks.length], [[], ['gone', 'back'], 0]);
  assert.match(refused.said[0], /needs a click/);
});

test('only a pinned session has the entry; a click is saved, and shown in this window at once', async () => {
  const { pin, sessions, calls } = await page();
  assert.equal(pin.sessionItem(sessions.get('t')), null);
  await entries(pin.sessionItem(sessions.get('s'))).find((one) => one.label === 'Green').onClick();
  assert.deepEqual(plain(calls), [['s', 'green'], 'drawn']);
  assert.equal(sessions.get('s').color, 'green');
});

test('a color that was not saved is said, and does not show', async () => {
  const { pin, sessions, calls } = await page({ ok: false });
  await entries(pin.sessionItem(sessions.get('s'))).find((one) => one.label === 'Green').onClick();
  assert.equal(calls.at(-1), 'The color of the session was not saved. disk full');
  assert.equal(sessions.get('s').color, 'red');
});

test('the header of a folder has the mark, and its name after the path; every window follows main', async () => {
  const { pin, listeners, element, calls } = await page({ folders: [{ folder: 'C:\\w\\a', color: 'blue' }] });
  const header = Object.assign(element(), { title: 'c:/w/a' });
  pin.dressFolder(header, 'c:/w/a');
  assert.deepEqual([header.dataset.pinColor, header.title], ['blue', 'c:/w/a\nColor: Blue']);
  listeners.folders([]);
  assert.deepEqual(calls, ['drawn']);
  const bare = element();
  pin.dressFolder(bare, 'c:/w/a');
  assert.deepEqual([bare.dataset.pinColor, bare.title], [undefined, '']);
});

test('the terminal header has one mark with a name, another after a change, and none without a pin', async () => {
  const { pin, sessions, terminalHeader } = await page();
  const session = sessions.get('s');
  pin.dressHeader(session);
  const [mark] = terminalHeader.children;
  assert.deepEqual([mark.dataset.pinColor, mark.title, mark.attributes], ['red', 'Color: Red', { role: 'img', 'aria-label': 'Color: Red' }]);
  pin.dressHeader(session);
  assert.equal(terminalHeader.children[0], mark, 'left alone while it is the same');
  session.color = 'gray';
  pin.dressHeader(session);
  assert.deepEqual(terminalHeader.children.map((el) => el.dataset.pinColor), ['gray']);
  session.starred = 0;
  pin.dressHeader(session);
  pin.dressHeader(undefined);
  assert.equal(terminalHeader.children.length, 0);
});

test('each color can be seen in both looks, on every ground a mark lies on, and each has its rule', () => {
  const channels = (color) => (color.startsWith('#') ? [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)) : color.split(' ').map(Number));
  const brightness = (rgb) => rgb.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [high, low] = [brightness(a), brightness(b)].sort((x, y) => y - x); return (high + 0.05) / (low + 0.05); };
  const css = fs.readFileSync(path.join(ROOT, 'public/pin-colors.css'), 'utf8');
  const weak = [];
  for (const { id } of Pin.COLORS) {
    assert.ok(css.includes(`[data-pin-color="${id}"] { --pin-color: var(--c-pin-${id}); }`), id);
    for (const [name, look] of Object.entries({ dark, light })) {
      const under = (tint, alpha) => channels(look[tint]).map((v, i) => v * alpha + channels(look['--c-raised-21'])[i] * (1 - alpha));
      // The list and the headers, a row that is open or under the pointer, the quick switcher and its chosen row.
      const grounds = [channels(look['--c-ground']), channels(look['--c-raised-21']), channels(look['--c-raised-24c']), under('--c-accent-tint2', 0.14), under('--c-veil', 0.06), under('--c-busy-tint', 0.16)];
      const least = Math.min(...grounds.map((ground) => contrast(channels(look[`--c-pin-${id}`]), ground)));
      if (least < 3) weak.push(`${id} in ${name}: ${least.toFixed(2)}`);
    }
  }
  assert.deepEqual(weak, []);
});

test('no two colors look alike to somebody who does not see red or green', () => {
  const linear = (color) => [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  // Machado, Oliveira and Fernandes 2009, at full strength.
  const eyes = {
    'all colors': [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
    'no red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
    'no green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  };
  const times = (rows, v) => rows.map((row) => row.reduce((sum, part, i) => sum + part * v[i], 0));
  // OKLab: the distance between two colors is about how different they look. 2 can just be seen side by side.
  const seen = (rgb) => times([[0.2104542553, 0.793617785, -0.0040720468], [1.9779984951, -2.428592205, 0.4505937099], [0.0259040371, 0.7827717662, -0.808675766]],
    times([[0.4122214708, 0.5363325363, 0.0514459929], [0.2119034982, 0.6806995451, 0.1073969566], [0.0883024619, 0.2817188376, 0.6299787005]], rgb).map(Math.cbrt));
  // Sixteen that are dark enough for a light ground cannot all be as far apart and still look as they are called. There the
  // second eight have less between them for such eyes. The name stands beside every one.
  const least = (name, who, ...at) => (who === 'all colors' ? 5.5 : name === 'light' && Math.max(...at) >= 8 ? 3 : 5.5);
  const alike = [];
  for (const [name, look] of Object.entries({ dark, light })) for (const [who, eye] of Object.entries(eyes)) {
    const all = Pin.COLORS.map(({ id }) => ({ id, at: seen(times(eye, linear(look[`--c-pin-${id}`])).map((v) => Math.min(1, Math.max(0, v)))) }));
    all.forEach((a, i) => all.slice(i + 1).forEach((b, k) => {
      const far = 100 * Math.hypot(...a.at.map((v, k) => v - b.at[k]));
      if (far < least(name, who, i, i + 1 + k)) alike.push(`${a.id} and ${b.id} in ${name}, ${who}: ${far.toFixed(1)}`);
    }));
  }
  assert.deepEqual(alike, []);
});
