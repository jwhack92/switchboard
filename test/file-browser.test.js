'use strict';
// public/file-browser.js: the folder list and the breadcrumb, on a fake page.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { Element } = require('../test-support/fake-page');
const browser = require('../public/file-browser.js');

const { visibleEntries, keyAction, typeAhead, keepSelection, breadcrumbFor, createFileBrowser } = browser;
const tick = () => new Promise(resolve => setImmediate(resolve));

const dir = name => ({ name, relativePath: name, type: 'directory' });
const file = (name, extra = {}) => ({ name, relativePath: name, type: 'file', viewable: true, size: 10, ...extra });

// ── Hidden entries ──────────────────────────────────────────────────

test('.git and node_modules folders are hidden and counted, nothing else', () => {
  const entries = [dir('.git'), dir('node_modules'), dir('node_modules_old'), dir('.github'), file('.git'), file('node_modules.js')];
  const { rows, hidden } = visibleEntries(entries, false);
  assert.deepEqual(rows.map(r => r.name), ['node_modules_old', '.github', '.git', 'node_modules.js']);
  assert.equal(rows[2].type, 'file', 'the worktree file called .git stays');
  assert.equal(hidden, 2);
  const all = visibleEntries(entries, true);
  assert.equal(all.rows.length, 6);
  assert.equal(all.hidden, 2);
});

// ── Keys ────────────────────────────────────────────────────────────

test('every movement key, both ends, an empty list and a single row', () => {
  const rows = [{ name: '..', type: 'up' }, ...'abcdefghij'.split('').map(name => file(name))];
  const at = (key, index, page = 4) => keyAction(key, { rows, index, page })?.index;
  assert.equal(at('ArrowUp', 3), 2);
  assert.equal(at('ArrowUp', 0), 0);
  assert.equal(at('ArrowDown', 3), 4);
  assert.equal(at('ArrowDown', 10), 10);
  assert.equal(at('Home', 7), 0);
  assert.equal(at('End', 2), 10);
  assert.equal(at('PageUp', 9), 5);
  assert.equal(at('PageUp', 2), 0);
  assert.equal(at('PageDown', 2), 6);
  assert.equal(at('PageDown', 9), 10);
  for (const key of ['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']) {
    assert.equal(keyAction(key, { rows: [], index: -1, page: 4 }).index, -1, `${key} on an empty list`);
    assert.equal(keyAction(key, { rows: [file('a')], index: 0, page: 4 }).index, 0, `${key} on one row`);
  }
});

test('the other keys', () => {
  const rows = [dir('src'), file('a.js')];
  const act = (key, index = 0, list = rows) => keyAction(key, { rows: list, index, page: 4 });
  assert.equal(act('Enter', 1).type, 'open');
  assert.equal(act('ArrowRight', 0).type, 'open', 'Right enters a folder');
  assert.equal(act('ArrowRight', 1).type, 'none', 'and does nothing on a file');
  assert.equal(act('ArrowLeft').type, 'up');
  assert.equal(act('Backspace').type, 'up');
  assert.equal(act('F5').type, 'refresh');
  assert.equal(act('Escape').type, 'leave');
  assert.equal(act('a').type, 'type');
  assert.equal(act('Enter', -1, []).type, 'none');
  assert.equal(act('ArrowLeft', -1, []).type, 'up', 'an empty folder can be left');
  assert.equal(act('Tab'), null);
  assert.equal(act('Shift'), null);
});

test('typed letters jump to a name; after the pause a letter starts over', () => {
  const names = ['', 'alpha', 'README.md', 'readme-old', 'reader', 'rest', 'axe'];
  let typed = typeAhead(null, 'r', 1000, names, 1);
  assert.equal(names[typed.index], 'README.md');
  typed = typeAhead(typed, 'e', 1200, names, typed.index);
  assert.equal(names[typed.index], 'README.md', 'the running word keeps the row that still fits');
  typed = typeAhead(typed, 'a', 1400, names, typed.index);
  assert.equal(names[typed.index], 'README.md', '`rea` finds readme');
  typed = typeAhead(typed, 'a', 3000, names, typed.index);
  assert.equal(names[typed.index], 'axe', 'a new word, from the row after');
  typed = typeAhead(typed, 'a', 3100, names, typed.index);
  assert.equal(names[typed.index], 'alpha', 'the same letter again walks on');
  assert.equal(typeAhead(null, 'z', 0, names, 2).index, -1);
});

test('the selection is kept by name, and by the nearest row when the name is gone', () => {
  const rows = [file('a'), file('new'), file('b'), file('c')];
  assert.equal(keepSelection(rows, 'b', 1), 2, 'a row was added above it');
  assert.equal(keepSelection(rows, 'gone', 2), 2);
  assert.equal(keepSelection(rows, 'gone', 9), 3);
  assert.equal(keepSelection([], 'gone', 2), -1);
});

// ── Breadcrumb ──────────────────────────────────────────────────────

test('the breadcrumb starts at the deepest root that holds the path', () => {
  const roots = [{ path: 'C:\\work\\app', label: 'Launch folder' }, { path: 'C:\\work\\app\\sub', label: 'Attached folder' }];
  const crumb = breadcrumbFor('C:\\work\\app\\sub\\src\\x.js', roots, 'win32');
  assert.equal(crumb.root, roots[1]);
  assert.equal(crumb.name, 'sub');
  assert.deepEqual(crumb.segments, [{ name: 'src', path: 'src' }, { name: 'x.js', path: 'src/x.js' }]);
  assert.equal(breadcrumbFor('C:\\work\\app\\y.js', [...roots].reverse(), 'win32').root, roots[0]);
});

test('the breadcrumb on win32 and posix: case, separators, near names, outside', () => {
  const win = [{ path: 'C:\\work\\app' }];
  assert.deepEqual(breadcrumbFor('c:/WORK/App/Src/a.js', win, 'win32').segments.map(s => s.name), ['Src', 'a.js']);
  assert.equal(breadcrumbFor('C:\\work\\app2\\a.js', win, 'win32'), null);
  assert.equal(breadcrumbFor('D:\\other\\a.js', win, 'win32'), null);
  assert.equal(breadcrumbFor('C:\\work\\app\\..\\secret.txt', win, 'win32'), null);
  assert.deepEqual(breadcrumbFor('C:\\work\\app', win, 'win32').segments, []);
  const posix = [{ path: '/work/app/' }];
  assert.deepEqual(breadcrumbFor('/work/app/src/a.js', posix, 'linux').segments.map(s => s.path), ['src', 'src/a.js']);
  assert.equal(breadcrumbFor('/work/App/a.js', posix, 'linux'), null, 'case counts');
  assert.deepEqual(breadcrumbFor('/work/app/a\\b.js', posix, 'linux').segments.map(s => s.name), ['a\\b.js']);
  assert.equal(breadcrumbFor('/a', [], 'linux'), null);
});

test('a breadcrumb is drawn with each folder clickable, a file outside the roots not at all', () => {
  const made = [];
  const pathEl = new Element('span');
  const toolbarEl = new Element('div');
  const clicked = [];
  browser.renderBreadcrumb({ el: toolbarEl, pathEl }, breadcrumbFor('C:\\w\\app\\src\\<b>.js', [{ path: 'C:\\w\\app' }], 'win32'), {
    document: { createElement: tag => { const el = new Element(tag); made.push(el); return el; } },
    isFile: true,
    menu: false,
    onFolder: relative => clicked.push(relative),
    onRoot: () => clicked.push('root'),
  });
  assert.equal(toolbarEl.classList.contains('has-crumbs'), true);
  const buttons = made.filter(el => el.tagName === 'BUTTON' && !el.classList.contains('crumb-more'));
  assert.deepEqual(buttons.map(el => el.textContent), ['app', 'src']);
  const last = pathEl.all('.crumb-last');
  assert.deepEqual(last.map(el => [el.tagName, el.textContent]), [['SPAN', '<b>.js']]);
  assert.equal(made.every(el => el.innerHTML === ''), true, 'names go in as text');
  for (const button of buttons) button.click();
  assert.deepEqual(clicked, ['root', 'src']);
});

test('a narrow breadcrumb folds the middle first, then the root; the name stays', () => {
  const pathEl = new Element('span');
  browser.renderBreadcrumb({ el: new Element(), pathEl }, breadcrumbFor('/w/app/one/two/three/name.js', [{ path: '/w/app' }], 'linux'), {
    document: { createElement: tag => new Element(tag) }, isFile: true, onFolder() {}, onRoot() {},
  });
  const parts = pathEl.all('.crumb-part');
  const shown = () => parts.filter(part => part.style.display !== 'none').map(part => part.children.at(-1).textContent);
  // Each shown part takes 100.
  Object.defineProperty(pathEl, 'scrollWidth', { get: () => shown().length * 100 });
  const fit = width => { pathEl.clientWidth = width; browser.fitCrumbs(pathEl); return shown(); };
  assert.deepEqual(fit(1000), ['app', 'one', 'two', 'three', 'name.js']);
  assert.deepEqual(fit(400), ['app', '...', 'three', 'name.js']);
  assert.deepEqual(fit(300), ['app', '...', 'name.js']);
  assert.deepEqual(fit(200), ['...', 'name.js']);
  assert.deepEqual(fit(150), ['name.js'], 'the name before the dots');
  assert.equal(parts.at(-1).children[0].style.display, 'none', 'and no slash in front of it');
  assert.equal(pathEl.classList.contains('crumbs-tight'), true);
  assert.deepEqual(fit(1000), ['app', 'one', 'two', 'three', 'name.js'], 'wider again');
  assert.equal(parts.at(-1).children[0].style.display, '');
  assert.equal(pathEl.classList.contains('crumbs-tight'), false);
});

test('a list at its root keeps the root however narrow', () => {
  const pathEl = new Element('span');
  browser.renderBreadcrumb({ el: new Element(), pathEl }, breadcrumbFor('/w/app', [{ path: '/w/app' }], 'linux'), {
    document: { createElement: tag => new Element(tag) }, onFolder() {}, onRoot() {},
  });
  Object.defineProperty(pathEl, 'scrollWidth', { get: () => 100 });
  pathEl.clientWidth = 10;
  browser.fitCrumbs(pathEl);
  assert.deepEqual(pathEl.all('.crumb-part').map(part => part.style.display || ''), ['', 'none']);
  assert.equal(pathEl.classList.contains('crumbs-tight'), true);
});

// ── Icons ───────────────────────────────────────────────────────────

test('each kind of file has its icon', () => {
  const window = {};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'icons.js'), 'utf8'), { window });
  const { ICONS } = window;
  const kinds = {
    fileCode: ['a.js', 'a.TS', 'a.py', 'a.cs', 'a.sh', 'a.ps1', 'a.css', 'a.html'],
    fileText: ['README.md', 'a.txt', 'a.log'],
    fileData: ['a.json', 'a.yaml', 'a.csv', 'a.toml', 'a.xml'],
    fileImage: ['a.png', 'a.JPG', 'a.svg', 'a.webp'],
    filePdf: ['a.pdf'],
    file: ['a.unknownending', 'Makefile', '.gitignore', 'trailing.', ''],
  };
  assert.equal(new Set(Object.keys(kinds).map(kind => ICONS[kind](14))).size, 6, 'six pictures');
  for (const [kind, names] of Object.entries(kinds)) {
    for (const name of names) assert.equal(ICONS.fileIcon(name, 'file'), ICONS[kind](14), `${name} is ${kind}`);
  }
  assert.equal(ICONS.fileIcon('x.js', 'directory'), ICONS.folder(14));
  assert.equal(ICONS.fileIcon('a.js', 'file', 12), ICONS.fileCode(12));
  for (const name of ['folder', 'back', 'forward', 'refresh', 'find', 'close', 'save', 'wrap', 'preview', 'gotoLine', 'copy']) {
    assert.match(ICONS[name](13), /^<svg[^>]* width="13" height="13"/, name);
  }
});

test('no emoji in the panel and the list', () => {
  for (const name of ['file-panel.js', 'file-browser.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8');
    assert.doesNotMatch(text, /\p{Extended_Pictographic}|\\u\{?1[Ff][0-9A-Fa-f]{3}/u, name);
  }
});

// ── The list ────────────────────────────────────────────────────────

function listPage({ folders, open = null, stored = {}, truncated } = {}) {
  const page = { folders, listed: [], opened: [], entered: [], left: 0, held: new Map(), open, now: 0 };
  const storage = new Map(Object.entries(stored));
  page.listEl = new Element('div');
  page.footEl = new Element('div');
  page.tab = { type: 'folder', root: 'C:\\w', path: '' };
  page.current = true;
  const list = createFileBrowser({
    listEl: page.listEl,
    footEl: page.footEl,
    document: { createElement: tag => new Element(tag) },
    platform: 'win32',
    storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    now: () => page.now,
    list: (rootPath, relative) => {
      page.listed.push(relative);
      const answer = () => {
        const entries = page.folders[relative];
        if (!entries) return { ok: false, error: `ENOENT ${rootPath} ${relative}` };
        return { ok: true, entries, total: truncated || entries.length, truncated: !!truncated };
      };
      if (!page.held.has(relative)) return Promise.resolve(answer());
      return new Promise(resolve => page.held.get(relative).push(() => resolve(answer())));
    },
    isCurrent: () => page.current,
    openDir: (_root, relative) => { page.tab.path = relative; page.pending = list.show(page.tab); },
    openFile: (_root, relative) => page.opened.push(relative),
    leave: () => page.left++,
    openPath: () => page.open,
  });
  page.list = list;
  page.storage = storage;
  page.show = async relative => { if (relative !== undefined) page.tab.path = relative; await list.show(page.tab); };
  page.rows = () => page.listEl.all('.file-browser-row');
  page.names = () => page.rows().map(row => row.all('.file-browser-name')[0].textContent);
  page.selected = () => page.rows().filter(row => row.attributes['aria-selected'] === 'true')
    .map(row => row.all('.file-browser-name')[0].textContent).join();
  page.key = async key => {
    const event = page.listEl.emit('keydown', { key });
    await tick();
    return event;
  };
  return page;
}

const TREE = {
  '': [dir('.git'), dir('docs'), { ...dir('src'), relativePath: 'src' }, file('a.md'), file('<img onerror=1>.txt')],
  docs: [file('x.md', { relativePath: 'docs\\x.md' })],
  src: [{ ...dir('lib'), relativePath: 'src\\lib' }, file('m.js', { relativePath: 'src\\m.js' })],
  'src\\lib': [],
};

test('rows are a listbox with one tab stop, names as text, and the hidden row toggles', async () => {
  const page = listPage({ folders: TREE });
  await page.show();
  assert.equal(page.listEl.tabIndex, 0);
  assert.equal(page.listEl.attributes.role, 'listbox');
  assert.equal(page.rows().every(row => row.attributes.role === 'option' && row.tabIndex === undefined), true);
  assert.deepEqual(page.names(), ['docs', 'src', 'a.md', '<img onerror=1>.txt', '1 hidden, show']);
  assert.equal(page.selected(), 'docs');
  assert.equal(page.listEl.attributes['aria-activedescendant'], page.rows()[0].id);
  page.listEl.emit('click', { target: page.rows().at(-1) });
  await tick();
  assert.equal(page.storage.get('fileBrowserShowHidden'), 'true');
  assert.deepEqual(page.names(), ['.git', 'docs', 'src', 'a.md', '<img onerror=1>.txt', '1 hidden shown, hide']);
  page.listEl.emit('click', { target: page.rows().at(-1) });
  await tick();
  assert.equal(page.names()[0], 'docs');
});

test('the keyboard walks the list, enters folders, goes up to the folder it left, and leaves', async () => {
  const page = listPage({ folders: TREE });
  await page.show();
  await page.key('ArrowDown');
  assert.equal(page.selected(), 'src');
  const event = await page.key('ArrowRight');
  assert.equal(event.defaultPrevented, true);
  assert.equal(page.tab.path, 'src');
  assert.deepEqual(page.names(), ['..', 'lib', 'm.js']);
  assert.equal(page.selected(), 'lib');
  await page.key('Enter');
  assert.equal(page.tab.path, 'src\\lib');
  assert.deepEqual(page.names(), ['..']);
  assert.match(page.footEl.all('.file-browser-empty')[0].textContent, /empty/);
  await page.key('Backspace');
  assert.equal(page.tab.path, 'src');
  assert.equal(page.selected(), 'lib', 'the folder just left');
  await page.key('ArrowLeft');
  assert.equal(page.tab.path, '');
  assert.equal(page.selected(), 'src');
  const listed = page.listed.length;
  await page.key('ArrowLeft');
  assert.equal(page.listed.length, listed, 'the root is not left');
  await page.key('End');
  await page.key('ArrowUp');
  await page.key('ArrowUp');
  await page.key('Enter');
  assert.deepEqual(page.opened, ['a.md']);
  await page.key('Home');
  assert.equal(page.selected(), 'docs');
  await page.key('a');
  assert.equal(page.selected(), 'a.md');
  await page.key('F5');
  assert.equal(page.listed.length, listed + 1);
  assert.equal(page.selected(), 'a.md');
  await page.key('Escape');
  assert.equal(page.left, 1);
  assert.equal(page.listEl.emit('keydown', { key: 'ArrowLeft', altKey: true }).defaultPrevented, false, 'history keys pass');
});

test('refresh and return keep the selection by name and the scroll position', async () => {
  const folders = { '': [file('b'), file('c'), file('d')], docs: [file('z')] };
  const page = listPage({ folders });
  await page.show();
  await page.key('ArrowDown');
  page.listEl.scrollTop = 30;
  page.listEl.emit('scroll');
  folders[''] = [file('a'), file('b'), file('c'), file('d')];
  await page.list.refresh();
  assert.equal(page.selected(), 'c');
  assert.equal(page.listEl.scrollTop, 30);
  await page.show('docs');
  page.listEl.scrollTop = 0;
  page.listEl.emit('scroll');
  await page.show('');
  assert.equal(page.selected(), 'c');
  assert.equal(page.listEl.scrollTop, 30);
  folders[''] = [file('a'), file('b'), file('d')];
  await page.list.refresh();
  assert.equal(page.selected(), 'd', 'the row that took its place');
});

test('a listing that answers after another folder was opened is dropped', async () => {
  const page = listPage({ folders: TREE });
  page.held.set('', []);
  const first = page.show('');
  await page.show('src');
  page.held.get('').shift()();
  await first;
  assert.deepEqual(page.names(), ['..', 'lib', 'm.js']);
  page.held.set('docs', []);
  const second = page.show('docs');
  assert.deepEqual(page.names(), [], 'the other folder\'s rows are not kept under this one');
  page.current = false;
  page.held.get('docs').shift()();
  await second;
  assert.deepEqual(page.names(), []);
});

test('an error shows the reason and Retry reads again', async () => {
  const folders = {};
  const page = listPage({ folders });
  await page.show();
  assert.deepEqual(page.rows(), []);
  assert.match(page.footEl.all('.file-browser-error')[0].textContent, /ENOENT/);
  folders[''] = [file('a')];
  page.footEl.all('.file-browser-retry')[0].click();
  await tick();
  assert.deepEqual(page.names(), ['a']);
  assert.deepEqual(page.footEl.all('.file-browser-error'), []);
});

test('the open file is marked and a cut listing says so', async () => {
  const page = listPage({ folders: TREE, open: 'c:\\W\\src\\m.js', truncated: 2500 });
  await page.show('src');
  const marked = page.rows().filter(row => row.classList.contains('fb-open'));
  assert.deepEqual(marked.map(row => row.all('.file-browser-name')[0].textContent), ['m.js']);
  assert.equal(marked[0].attributes['aria-current'], 'true');
  assert.equal(page.footEl.all('.file-browser-truncated')[0].textContent, 'Showing the first 2 of 2500 entries.');
});

test('a size in words, as the list, the notice of a long file and the pictures of a diff show it', () => {
  const { formatBytes } = require('../public/file-browser');
  assert.deepEqual([12, 1536, 20480, 3 * 1048576, null].map(formatBytes), ['12 B', '1.5 KB', '20 KB', '3.0 MB', '']);
});
