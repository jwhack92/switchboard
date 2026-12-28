'use strict';
// Reading notes (public/note-view.js) on the small page of test-support/viewer-page.js: the panel of the
// memory notes keeps all that viewer-unsaved.test.js asks of a ViewerPanel, its preview has the links,
// and a read-only note never goes near the channels that make a file savable. Its DOM does not parse
// HTML: clicks, focus and layout are checked in the real app (scripts/smoke).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { viewerPage, type, notice } = require('../test-support/viewer-page');
const { cut } = require('../test-support/source-cut');

const A = '/m/a.md';

function setup() {
  const page = viewerPage({ disk: new Map([[A, '# A\n[[b]]']]) });
  const { El } = page;
  El.prototype.after = function after(other) { this.parentElement.insertBefore(other, this.parentElement.children[this.parentElement.children.indexOf(this) + 1]); };
  Object.assign(page.api, {
    asked: [], notes: new Map([['/kb/k.md', '# K\n[[a]]'], ['/kb/l.md', 'L']]), openedPlans: [],
    getNoteLinks: async (file, keys) => { page.api.asked.push([file, [...keys]]); return { known: true, reading: false, links: keys.map((k) => [k, []]), backlinks: [], backlinkCount: 0 }; },
    readNote: async (file) => (page.api.notes.has(file)
      ? { ok: true, path: file, title: 'Title of ' + file, where: 'kb', content: page.api.notes.get(file) } : { ok: false, error: 'This file is no longer there.' }),
    readMemory: async (file) => (page.disk.has(file) ? { content: page.disk.get(file) } : { content: '', missing: true }),
  });
  page.run('view-turn.js', 'note-markup.js', 'note-list.js', 'note-view.js', 'view-history.js');
  page.window.placeInNote = () => undefined; // it measures lines
  const container = page.body.appendChild(new El());
  const hidden = () => { const el = new El(); el.style.display = 'none'; return el; };
  const { window } = page;
  Object.assign(window, {
    memoryViewer: container, planViewer: page.body.appendChild(hidden()), planPanel: page.panel(), markOpenNote() {}, noteKind: 'all', placeholder: new El(),
    settingsViewer: hidden(), jsonlViewer: hidden(), statsViewer: hidden(), projectViewer: hidden(), terminalArea: hidden(),
    hideAllViewers() { container.style.display = window.planViewer.style.display = 'none'; },
    noteGraph: null, closeNoteGraph() {}, closeCoveringViews() {}, closeOpenMenus() {}, activeTab: 'memory', quickSwitcher: null, historyPanel: null, processView: null, isDialogOpen: () => false,
    showQuickSwitchNote: (text) => page.said.push(text),
  });
  page.said = [];
  page.listed = [];
  window.showNotes = (kind) => page.listed.push(kind);
  container.style.display = 'none';
  page.window.memoryPanel = page.eval('(c) => new NotePanel(c, { language: "markdown", storageKey: "p", onSave: (...a) => window.api.saveFileForPanel(...a) })')(container);
  page.eval('var currentMemoryFilePath, currentMemoryContent;');
  page.eval(cut('public/plans-memory-view.js', 'const holdsFile = ', 'function hideAllViewers() {'));
  page.eval(cut('public/plans-memory-view.js', 'async function openMemory(file, '));
  return { page, panel: page.window.memoryPanel, container, open: (note, options) => page.eval('openNote')(note, options) };
}
const memory = (file) => ({ kind: 'memory', path: file, title: path.basename(file) });
const kb = (file) => ({ kind: 'kb', path: file, title: path.basename(file) });
const reader = (container) => container.querySelector('.note-reader');

test('the preview of a memory note has the links as links, also after a change on disk', async () => {
  const { page, panel } = setup();
  panel.open('a.md', A, page.disk.get(A));
  panel._setPreview(true);
  assert.equal(panel.previewEl.innerHTML, 'rendered:# A\n[b](#note:n%3Ab)');
  await page.write(A, '[[c]]');
  assert.equal(panel.previewEl.innerHTML, 'rendered:[c](#note:n%3Ac)');
  assert.deepEqual(page.api.asked.at(-1), [A, ['n:c']]);
  assert.equal(panel.getContent(), '[[c]]', 'the text itself is never rewritten');
  assert.match(panel.links.el.textContent, /1 link leads nowhere.*c/);
});

test('a very long file opens as text, however the last one was shown; the button still draws it', () => {
  const { page, panel } = setup();
  panel.open('a.md', A, page.disk.get(A));
  panel._togglePreview();
  panel.open('b.md', '/m/b.md', 'x');
  assert.equal(panel.previewMode, true);
  panel.open('c.md', '/m/c.md', 'x'.repeat(1024 * 1024 + 1));
  assert.equal(panel.previewMode, false);
  panel._togglePreview();
  assert.equal(panel.previewMode, true);
});

test('typed text outlives a visit to a read-only note', async () => {
  const { page, panel, container, open } = setup();
  await open(memory(A));
  type(panel, ' MINE');
  await open(kb('/kb/k.md'));
  assert.ok(container.classList.contains('shows-reader'));
  assert.equal(panel.getContent(), '# A\n[[b]] MINE', 'the editor stays as it is behind it');
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  assert.ok(!container.classList.contains('shows-reader'));
  assert.equal(panel.getContent(), '# A\n[[b]] MINE');
  assert.equal(notice(panel), null);
  assert.deepEqual(page.saves, []);
});

test('a read-only note is read by its own channel only, is not watched as a panel file, and has no way to save', async () => {
  const { page, container, open } = setup();
  const watched = [];
  page.api.watchFile = async (file) => { watched.push(file); return { ok: true }; };
  await open(kb('/kb/k.md'));
  const el = reader(container);
  assert.match(el.textContent, /Title of \/kb\/k\.md.*Read only/);
  assert.equal(el.querySelector('.markdown-preview').innerHTML, 'rendered:# K\n[a](#note:n%3Aa)');
  assert.equal(el.querySelector('.fp-save-btn'), null);
  page.api.notes.set('/kb/k.md', 'new');
  page.eval('refreshOpenNote()');
  await page.settle();
  assert.equal(el.querySelector('.markdown-preview').innerHTML, 'rendered:new');
  page.api.notes.delete('/kb/k.md');
  page.eval('refreshOpenNote()');
  await page.settle();
  assert.match(el.querySelector('.note-words').textContent, /no longer there/);
  assert.equal(el.querySelector('.markdown-preview').children.length, 0);
  assert.deepEqual([page.reads, page.saves, watched], [[], [], []]);
});

test('back to a memory note that was deleted: it is said, there is no empty editor, and the note is shown once it is back', async () => {
  const { page, panel, container, open } = setup();
  await open(memory(A));
  await open(kb('/kb/k.md'));
  page.disk.delete(A);
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  const words = () => reader(container).querySelector('.note-words').textContent;
  assert.match(words(), /no longer there/);
  assert.ok(container.classList.contains('shows-reader'));
  await page.eval('goInViewHistory(1)');
  await page.settle();
  assert.equal(words(), '');
  assert.match(reader(container).textContent, /Title of \/kb\/k\.md/);
  page.disk.set(A, 'back');
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  assert.ok(!container.classList.contains('shows-reader'));
  assert.equal(panel.getContent(), 'back');
});

test('notes are in the one history of the window: each link is a step at once, with the place, and an editor that is still right is not made anew', async () => {
  const { page, panel, container, open } = setup();
  page.disk.set('/m/c.md', 'C');
  let place = { top: 7 };
  const went = [];
  Object.assign(page.window, { placeInNote: () => place, goToPlace: (where, focus) => went.push([where, focus]) });
  await open(memory(A), { focus: true });
  type(panel, ' MINE');
  const editor = panel.editorView;
  await open(kb('/kb/k.md'));
  place = { top: 9 };
  await open(kb('/kb/l.md')); // sooner than a view that is only looked at counts
  const buttons = () => [...container.querySelectorAll('.note-nav')].at(-1).children.map((b) => b.disabled);
  assert.deepEqual(buttons(), [false, true]);
  went.length = 0;
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  assert.match(reader(container).textContent, /Title of \/kb\/k\.md/);
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  assert.deepEqual(JSON.parse(JSON.stringify(went)), [[{ top: 9 }, true], [{ top: 7 }, true]]);
  assert.equal(panel.editorView, editor);
  assert.deepEqual(buttons(), [true, false]);
  await page.eval('goInViewHistory(-1)');
  assert.deepEqual(page.said, ['Nothing to go back to']);
});

test('back to a plan that was deleted: it is said, and the plan is shown once it is back', async () => {
  const { page, container, open } = setup();
  const { planPanel, planViewer } = page.window;
  for (const el of [container, planViewer]) el.offsetParent = page.body;
  let isThere = false;
  page.window.openPlan = async () => { if (!isThere) return false; page.window.hideAllViewers(); planViewer.style.display = 'flex'; planPanel.open('P', '/plans/p.md', 'plan'); return true; };
  await open({ kind: 'plan', path: '/plans/p.md', title: 'P' });
  assert.match(reader(container).querySelector('.note-words').textContent, /no longer there/);
  assert.ok(container.classList.contains('shows-reader'));
  assert.equal(page.eval('noteOnScreen()').panel, null);
  isThere = true;
  page.eval('refreshOpenNote()');
  await page.settle();
  assert.ok(!container.classList.contains('shows-reader'));
  assert.equal(page.eval('noteOnScreen()').panel, planPanel);
});

test('a deleted memory note with typed text is still shown with that text', async () => {
  const { page, panel, container, open } = setup();
  await open(memory(A));
  type(panel, ' MINE');
  await open(kb('/kb/k.md'));
  page.disk.delete(A);
  await open(memory(A));
  assert.ok(!container.classList.contains('shows-reader'));
  assert.equal(panel.getContent(), '# A\n[[b]] MINE');
});

test('a link to neither a note nor the web is not followed, and that is said', () => {
  const { page, panel } = setup();
  panel.open('a.md', A, 'x');
  const click = (href) => {
    const anchor = Object.assign(new page.El('a'), { getAttribute: () => href });
    anchor.closest = () => anchor;
    let isStopped = false;
    panel.previewEl.fire('click', { target: anchor, preventDefault() { isStopped = true; } });
    return [isStopped, panel.links.said.textContent];
  };
  for (const href of ['index.html', '../other/file.png', '/abs/note.md', '?', 'file:///x', '//host/x']) {
    const [isStopped, said] = click(href);
    assert.ok(isStopped, href);
    assert.ok(said.includes(`“${href}” is not opened`), said);
  }
  for (const href of ['https://example.invalid/', 'HTTP://example.invalid', 'mailto:a@example.invalid']) assert.equal(click(href)[0], false, href);
});

test('in an editor a link to another file of the project opens it, and is not said to lead nowhere', async () => {
  const { page, panel } = setup();
  page.window.FileRefs = require('../public/file-refs.js');
  const wanted = [];
  page.api.resolveTerminalFiles = async (references, context) => { wanted.push([[...references], context.fromFile]); return references.map((one) => (one === 'docs/x.md' ? { filePath: '/w/docs/x.md' } : null)); };
  panel.refs = {};
  const opened = [];
  panel.openLinked = (target) => opened.push({ ...target });
  page.disk.set(A, '[x](docs/x.md) [y](gone.md)');
  panel.links.files = { find: (references) => page.api.resolveTerminalFiles(references, panel._linkContext()), open: (target) => panel.openLinked(target) };
  panel.open('a.md', A, page.disk.get(A));
  await page.settle();
  assert.deepEqual(wanted, [[['docs/x.md', 'gone.md'], A]]);
  assert.match(panel.links.el.textContent, /1 link leads nowhere.*gone\.md/);
  const click = async (href) => {
    const anchor = Object.assign(new page.El('a'), { getAttribute: () => href });
    anchor.closest = () => anchor;
    let isStopped = false;
    panel.previewEl.fire('click', { target: anchor, preventDefault() { isStopped = true; } });
    await page.settle();
    return isStopped;
  };
  assert.equal(await click('#note:' + encodeURIComponent('f:docs/x.md') + '#part'), true);
  assert.deepEqual(opened, [{ filePath: '/w/docs/x.md', anchor: 'part' }]);
  assert.equal(await click('src/main.js'), false, 'file-refs.js opens it');
  assert.equal(await click('file:///x'), true, 'and this nobody does');
});

test('a note that cannot be opened is said in a box, and what was on screen stays the one that is open', async () => {
  const { page, container, open } = setup();
  await open(kb('/kb/k.md'));
  page.api.readMemory = async () => ({ content: '', error: 'The drive does not answer.' });
  const boxes = [];
  page.window.alertDialog = async (text) => { boxes.push(text); };
  assert.equal(await open(memory(A)), false);
  assert.deepEqual(boxes, ['The drive does not answer.']);
  assert.equal(page.eval('openedNote.path'), '/kb/k.md');
  assert.ok(container.classList.contains('shows-reader'));
  page.api.readMemory = async () => { page.eval('takeViewTurn()'); return { content: 'late' }; };
  assert.equal(await open(memory(A)), false, 'the user went elsewhere meanwhile');
  assert.equal(page.eval('openedNote.path'), '/kb/k.md');
});

test('a skill goes by the name of its folder', async () => {
  const { page, panel, open } = setup();
  const file = '/h/.claude/skills/paint/SKILL.md';
  page.disk.set(file, 'how to paint');
  await open(memory(file));
  assert.equal(panel.title, 'paint/SKILL.md');
});

test('a read-only note shows an image as its description', () => {
  const { page } = setup();
  const { renderMarkdownSafe } = require('../public/markdown-sanitize');
  page.window.renderFilePreview = (text) => renderMarkdownSafe(text, () => '<p><img src="/a/b.png" alt="a src=&quot;x&quot; boat" title="t"> src="kept" <img alt="no" src="../c.png"></p>');
  assert.equal(page.eval('readOnlyHtml')(''), '<p><img alt="a src=&quot;x&quot; boat" title="t"> src="kept" <img alt="no"></p>');
});

test('of several notes asked for at once the last one is shown', async () => {
  const { page, container, open } = setup();
  let answer;
  const real = page.api.readNote;
  page.api.readNote = () => { page.api.readNote = real; return new Promise((r) => { answer = r; }); };
  open(kb('/kb/k.md'));
  await page.settle();
  open(memory(A));
  const last = open(kb('/kb/l.md'));
  answer({ ok: true, title: 'late', content: 'late' });
  await last;
  assert.match(reader(container).textContent, /Title of \/kb\/l\.md/);
  assert.equal(page.window.memoryPanel.filePath, '', 'the one in between was never opened');
});

test('the page loads what the notes need, in order, and the memory panel is the one with links', () => {
  const read = (file) => fs.readFileSync(path.join(__dirname, '..', 'public', file), 'utf8');
  const html = read('index.html');
  const at = ['viewer-panel.js', 'note-markup.js', 'note-list.js', 'note-view.js', 'view-history.js', 'plans-memory-view.js', 'app.js'].map((f) => html.indexOf(`<script defer src="${f}"></script>`));
  assert.ok(at.every((n) => n > 0));
  assert.deepEqual([...at].sort((a, b) => a - b), at);
  assert.match(html, /href="notes\.css"/);
  assert.match(read('notes.css'), /\.memory-item \{ content-visibility: auto;/, 'a list of thousands is laid out only where it is seen');
  assert.match(read('app.js'), /const memoryPanel = new NotePanel\(memoryViewer/);
  // read-file-for-panel makes what it reads savable (main.js, panelPaths).
  assert.doesNotMatch(read('note-view.js'), /readFileForPanel\(|watchFile\(|saveMemory/);
});

test('back to a note is back to the list it was opened from', async () => {
  const { page, open } = setup();
  page.window.noteKind = 'plan';
  await open(memory(A));
  page.window.noteKind = 'all';
  await open(kb('/kb/k.md'));
  await page.eval('goInViewHistory(-1)');
  await page.settle();
  assert.deepEqual(page.listed, ['plan']);
});
