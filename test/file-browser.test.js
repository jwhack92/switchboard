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
  const page = { folders, listed: [], opened: [], entered: [], above: [], outside: [], shownIn: [], menus: [], left: 0, held: new Map(), open, now: 0, busy: false };
  const storage = new Map(Object.entries(stored));
  page.listEl = new Element('div');
  page.footEl = new Element('div');
  page.headEl = new Element('div');
  page.tab = { type: 'folder', root: 'C:\\', path: '' };
  page.current = true;
  const list = createFileBrowser({
    listEl: page.listEl,
    footEl: page.footEl,
    headEl: page.headEl,
    document: { createElement: tag => new Element(tag) },
    platform: 'win32',
    storage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) },
    now: () => page.now,
    list: (rootPath, relative) => {
      page.listed.push(relative);
      const answer = () => {
        const entries = page.folders[relative];
        if (!entries) return page.answers?.[relative] || { ok: false, error: `not read: ${rootPath} ${relative}` };
        return { ok: true, entries, total: truncated || entries.length, truncated: !!truncated };
      };
      if (!page.held.has(relative)) return Promise.resolve(answer());
      return new Promise(resolve => page.held.get(relative).push(() => resolve(answer())));
    },
    isCurrent: () => page.current,
    openDir: (_root, relative) => { page.tab.path = relative; page.pending = list.show(page.tab); },
    openAbove: folder => { page.above.push(folder); Object.assign(page.tab, { root: folder, path: '' }); page.pending = list.show(page.tab); },
    openFile: (_root, relative) => page.opened.push(relative),
    openOutside: async filePath => { page.outside.push(filePath); return page.problem || null; },
    showInFolder: filePath => page.shownIn.push(filePath),
    menu: (entry, position) => page.menus.push([entry?.name || null, position]),
    isBusy: () => page.busy,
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
  assert.deepEqual(page.listEl.all('.file-browser-up').map((row) => row.attributes['aria-label']), ['Up one folder']); // ".." is only a sign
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
  assert.match(page.footEl.all('.file-browser-error')[0].textContent, /not read/);
  folders[''] = [file('a')];
  page.footEl.all('.file-browser-retry')[0].click();
  await tick();
  assert.deepEqual(page.names(), ['a']);
  assert.deepEqual(page.footEl.all('.file-browser-error'), []);
});

test('the open file is marked and a cut listing says so', async () => {
  const page = listPage({ folders: TREE, open: 'c:\\SRC\\m.js', truncated: 2500 });
  await page.show('src');
  const marked = page.rows().filter(row => row.classList.contains('fb-open'));
  assert.deepEqual(marked.map(row => row.all('.file-browser-name')[0].textContent), ['m.js']);
  assert.equal(marked[0].attributes['aria-current'], 'true');
  assert.equal(page.footEl.all('.file-browser-truncated')[0].textContent, 'Showing the first 2 of 2500 entries by name.');
});

test('a size in words, as the list, the notice of a long file and the pictures of a diff show it', () => {
  const { formatBytes } = require('../public/file-browser');
  assert.deepEqual([12, 1536, 20480, 3 * 1048576, null].map(formatBytes), ['12 B', '1.5 KB', '20 KB', '3.0 MB', '']);
});

// ── Whole paths ─────────────────────────────────────────────────────

test('the folder above, up to the drive, the share or "/"', () => {
  const up = (path, platform = 'win32') => browser.parentFolder(path, platform);
  assert.equal(up('C:\\w\\app'), 'C:\\w');
  assert.equal(up('c:/w/app/'), 'C:\\w');
  assert.equal(up('C:\\w'), 'C:\\', 'not "C:", which is where some program is on that drive');
  assert.equal(up('C:\\'), null);
  assert.equal(up('C:'), null);
  assert.equal(up('\\\\nas\\share\\a'), '\\\\nas\\share');
  assert.equal(up('\\\\nas\\share'), null);
  assert.equal(up('/w/app', 'linux'), '/w');
  assert.equal(up('/w', 'linux'), '/');
  assert.equal(up('/', 'linux'), null);
  assert.equal(up('w\\app'), null);
});

test('the breadcrumb of a whole path has every folder from the drive on', () => {
  const parts = (path, platform) => { const { root, name, segments } = browser.wholePath(path, platform); return [[name, root.path], ...segments.map(one => [one.name, one.path])]; };
  assert.deepEqual(parts('C:\\w\\app', 'win32'), [['C:', 'C:\\'], ['w', 'C:\\w'], ['app', 'C:\\w\\app']]);
  assert.deepEqual(parts('\\\\nas\\share\\a', 'win32'), [['\\\\nas\\share', '\\\\nas\\share'], ['a', '\\\\nas\\share\\a']]);
  assert.deepEqual(parts('/w/a b', 'linux'), [['/', '/'], ['w', '/w'], ['a b', '/w/a b']]);
  assert.equal(browser.wholePath('w', 'linux'), null);
});

test('a path that is typed: whole, from the folder on screen on, with quotes, with dots', () => {
  const typed = (text, platform = 'win32') => browser.typedPath(text, platform === 'win32' ? 'C:\\w\\app' : '/w/app', platform);
  assert.equal(typed(' "D:\\x y\\z.txt" '), 'D:\\x y\\z.txt');
  assert.equal(typed('d:/x//y/'), 'D:\\x\\y');
  assert.equal(typed('src\\lib'), 'C:\\w\\app\\src\\lib');
  assert.equal(typed('..'), 'C:\\w');
  assert.equal(typed('..\\..\\..\\..'), 'C:\\');
  assert.equal(typed('C:\\w\\.\\app\\..\\other'), 'C:\\w\\other');
  assert.equal(typed('\\x'), 'C:\\x', 'from the top of this drive');
  assert.equal(typed('C:'), 'C:\\');
  assert.equal(typed('  '), null);
  assert.equal(typed('src/lib', 'linux'), '/w/app/src/lib');
  assert.equal(typed('/etc/hosts', 'linux'), '/etc/hosts');
});

test('a click on the dots of a whole path gives what is folded, the deepest first', () => {
  const pathEl = new Element('span');
  let folded = null;
  browser.renderBreadcrumb({ el: new Element(), pathEl }, browser.wholePath('/w/app/one/two', 'linux'), {
    document: { createElement: tag => new Element(tag) }, onFolder() {}, onRoot() {}, onMore: (_event, parts) => { folded = parts.map(part => part.path); },
  });
  const parts = pathEl.all('.crumb-part');
  const shown = () => parts.filter(part => part.style.display !== 'none').length * 100;
  Object.defineProperty(pathEl, 'scrollWidth', { get: shown });
  const at = width => { pathEl.clientWidth = width; browser.fitCrumbs(pathEl); pathEl.all('.crumb-more')[0].click(); return folded; };
  assert.deepEqual(at(400), ['/w/app', '/w']);
  assert.deepEqual(at(200), ['/w/app/one', '/w/app', '/w', '/'], 'the drive too, once it is folded');
});

test('a screen reader hears what the "/" at the start of a path is, and the names of the others', () => {
  const first = (path, platform) => {
    const pathEl = new Element('span');
    browser.renderBreadcrumb({ el: new Element(), pathEl }, browser.wholePath(path, platform), {
      document: { createElement: tag => new Element(tag) }, onFolder() {}, onRoot() {},
    });
    return pathEl.all('.crumb-root')[0];
  };
  assert.equal(first('/w/app', 'linux').attributes['aria-label'], 'The top folder');
  assert.equal(first('C:\\w\\app', 'win32').attributes['aria-label'], undefined);
});

// ── Order and columns ───────────────────────────────────────────────

test('folders first, then by name, date or size, and those that are equal by name', () => {
  const entries = [{ ...dir('a'), mtimeMs: 1 }, { ...dir('b'), mtimeMs: 9 },
    file('c', { mtimeMs: 5, size: 3 }), file('d', { mtimeMs: 7, size: 1 }), file('e', { mtimeMs: 5, size: 2 })];
  const names = (by, down) => browser.sortEntries(entries, { by, down }).map(entry => entry.name).join('');
  assert.equal(names('name', false), 'abcde');
  assert.equal(names('name', true), 'baedc');
  assert.equal(names('changed', true), 'badce');
  assert.equal(names('changed', false), 'abced');
  assert.equal(names('size', true), 'abced', 'a folder has no size');
  assert.equal(names('size', false), 'abdec');
  const next = (stored, by) => { const { by: to, down } = browser.nextSort(browser.sortOf(stored), by); return `${to} ${down}`; };
  assert.equal(next(null, 'name'), 'name true');
  assert.equal(next(null, 'changed'), 'changed true', 'the newest first');
  assert.equal(next('changed:down', 'changed'), 'changed false');
  assert.equal(next('size:up', 'name'), 'name false');
  assert.deepEqual(browser.sortOf('nonsense:down'), { by: 'name', down: false });
});

test('the date is a time today, a day this year, and has its year before that', () => {
  const now = new Date(2026, 11, 27, 14).getTime();
  const said = (...at) => browser.shortDate(new Date(...at).getTime(), now);
  assert.match(said(2026, 11, 27, 10, 42), /10.42/);
  assert.match(said(2026, 11, 24, 10, 42), /24/);
  assert.doesNotMatch(said(2026, 11, 24, 10, 42), /42|2026/);
  assert.match(said(2025, 11, 27, 10, 42), /2025/);
  assert.equal(browser.shortDate(0, now), '');
});

test('in a narrow panel the size goes first, then the date; a very long name takes neither from the others', () => {
  const at = (width, name) => { const { changed, size } = browser.columnsFor(width, name); return `${changed ? 'date' : ''}${size ? ' size' : ''}`; };
  assert.equal(at(440, 200), 'date size');
  assert.equal(at(440, 900), 'date size');
  assert.equal(at(360, 200), 'date');
  assert.equal(at(290, 200), '');
  assert.equal(at(290, 80), 'date size');
});

const cells = (page, name) => page.rows().map(row => row.all(`.file-browser-${name}`)[0]?.textContent || '');

test('a click on a heading sorts and is remembered; an empty folder has no headings', async () => {
  const folders = { '': [file('a', { mtimeMs: 1e12 }), file('b', { mtimeMs: 2e12, size: 2048 })], none: [] };
  const page = listPage({ folders });
  page.now = 2e12;
  await page.show();
  const [name, changed] = page.headEl.all('.file-browser-heading');
  assert.equal(name.attributes['aria-label'], 'Name, A to Z');
  changed.click();
  assert.deepEqual(page.names(), ['b', 'a']);
  assert.equal(changed.attributes['aria-label'], 'Changed, newest first');
  assert.equal(page.storage.get('fileBrowserSort'), 'changed:down');
  assert.equal(page.selected(), 'a', 'the row that was chosen');
  assert.deepEqual(cells(page, 'size'), ['2.0 KB', '10 B']);
  assert.equal(cells(page, 'changed').every(Boolean), true);
  changed.click();
  assert.deepEqual(page.names(), ['a', 'b']);
  await page.show('none');
  assert.equal(page.headEl.style.display, 'none');
});

// ── Up, and what does not open here ─────────────────────────────────

test('from the top of its root the list goes on to the folder above, up to the drive, and marks where it came from', async () => {
  const page = listPage({ folders: { '': [dir('app'), dir('Docs'), dir('w')] } });
  page.tab.root = 'C:\\w\\docs';
  await page.show();
  assert.equal(page.names()[0], '..');
  page.listEl.emit('click', { target: page.rows()[0] });
  await tick();
  assert.deepEqual(page.above, ['C:\\w']);
  assert.equal(page.selected(), 'Docs', 'however it was spelled');
  const [first] = page.rows();
  await page.list.refresh();
  assert.equal(page.rows()[0], first, 'brought into view once, not at each look');
  assert.equal(page.list.canGoUp(), true);
  await page.key('Backspace');
  assert.deepEqual(page.above, ['C:\\w', 'C:\\']);
  assert.equal(page.selected(), 'w');
  assert.equal(page.names()[0], 'app', 'nothing is above the drive');
  assert.equal(page.list.canGoUp(), false);
  await page.key('Backspace');
  assert.equal(page.above.length, 2);
});

test('a double click opens once', async () => {
  const page = listPage({ folders: TREE });
  await page.show();
  const click = detail => page.listEl.emit('click', { target: page.rows()[0], detail });
  click(1);
  await tick();
  assert.equal(page.tab.path, 'docs');
  click(2);   // on the row that stands there now
  await tick();
  assert.equal(page.tab.path, 'docs');
});

test('a file with no preview goes to its program, or its row says why not and shows it in its folder', async () => {
  const folders = { '': [file('big.log', { viewable: false, isLong: true }), file('setup.exe', { viewable: false }), file('z.md')] };
  const page = listPage({ folders });
  page.tab.root = 'C:\\w';
  await page.show();
  const click = async at => { page.listEl.emit('click', { target: page.rows()[at] }); await tick(); };
  const why = () => page.listEl.all('.file-browser-why');
  await click(1);
  assert.deepEqual(page.opened, ['big.log'], 'the viewer shows the end of a long text');
  await click(2);
  assert.deepEqual(page.outside, ['C:\\w\\setup.exe']);
  assert.deepEqual(why(), []);
  page.problem = 'It could start something.';
  await click(2);
  assert.match(why()[0].textContent, /^It could start something\./);
  assert.equal(page.listEl.children.indexOf(why()[0]), page.listEl.children.indexOf(page.rows()[2]) + 1, 'right under it');
  why()[0].all('.fp-toolbar-btn')[0].click();
  assert.deepEqual(page.shownIn, ['C:\\w\\setup.exe']);
  await page.list.refresh();
  assert.equal(why().length, 1, 'nothing changed: it stays');
  await page.key('ArrowDown');
  assert.deepEqual(why(), []);
});

test('a link opens what it leads to in the folder; one that leads out of it says so', async () => {
  const link = name => ({ name, relativePath: name, type: 'other', isLink: true });
  const page = listPage({ folders: { '': [link('in'), link('note'), link('out'), link('dead')], in: [] } });
  page.answers = { note: { ok: false, code: 'NOT_A_FOLDER', error: 'x' }, out: { ok: false, error: 'It leads outside.' }, dead: { ok: false, code: 'ENOENT', error: 'ENOENT: x' } };
  await page.show();
  const click = async at => { page.listEl.emit('click', { target: page.rows()[at] }); await tick(); return page.listEl.all('.file-browser-why')[0]?.textContent || ''; };
  await click(1);
  assert.deepEqual(page.opened, ['note']);
  assert.match(await click(2), /^It leads outside\./);
  assert.match(await click(3), /^This link leads to nothing\./);
  await click(0);
  assert.equal(page.tab.path, 'in');
});

test('the rows stay when nothing changed, and while a name is typed among them', async () => {
  const folders = { '': [file('a'), file('b')] };
  const page = listPage({ folders });
  await page.show();
  const [first] = page.rows();
  await page.list.refresh();
  assert.equal(page.rows()[0], first);
  folders[''] = [file('a'), file('b', { size: 11 })];
  page.busy = true;
  await page.list.refresh();
  assert.equal(page.rows()[0], first);
  page.busy = false;
  await page.list.refresh();
  assert.notEqual(page.rows()[0], first);
  assert.deepEqual(cells(page, 'size'), ['10 B', '11 B']);
});

test('the menu is that of the row under the pointer, or of the folder', async () => {
  const page = listPage({ folders: { '': [file('a')], docs: [file('b')] } });
  await page.show('docs');
  const press = target => page.listEl.emit('contextmenu', { target, clientX: 3, clientY: 4 });
  assert.equal(press(page.rows()[1]).defaultPrevented, true);
  press(page.rows()[0]);
  press(page.listEl);
  assert.deepEqual(page.menus.map(([name]) => name), ['b', null, null]);
  assert.deepEqual(page.menus[0][1], { x: 3, y: 4 });
});

test('a folder that went away is said in words', async () => {
  const page = listPage({ folders: {} });
  page.answers = { '': { ok: false, code: 'ENOENT', error: "ENOENT: no such file or directory, lstat 'C:\\w'" }, locked: { ok: false, error: 'EPERM: operation not permitted, scandir' } };
  await page.show();
  assert.equal(page.footEl.all('.file-browser-error')[0].textContent, 'This folder is not there any more.');
  await page.show('locked');
  assert.equal(page.footEl.all('.file-browser-error')[0].textContent, 'You are not allowed to read this folder.');
});
