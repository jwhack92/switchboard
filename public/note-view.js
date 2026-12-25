// note-view.js: reading notes in the Memory tab: links that can be clicked, what
// links here, and the view of a file that is read only. Back and forward are the
// window's own (view-history.js); this file knows where in a note the reader was.
//
// Three kinds of page show a note. A memory note is in memoryPanel, an editor
// (NotePanel below: a ViewerPanel whose preview knows the links). A file of a
// knowledge folder or a handoff is in noteReader, which has no editor at all: a
// ViewerPanel reads a changed file through read-file-for-panel, and what main
// reads there may be saved from then on. A plan opens in planPanel.
//
// openNote() is the way to all three. Which file a link leads to is main's
// answer each time (note-links); the page only ever names what main gave it.
//
// Depends on: note-markup.js, note-list.js, note-hit.js, viewer-panel.js,
//   viewer-toolbar.js, front-matter.js, markdown-diagrams.js
// Depends on globals, when called: memoryPanel, planPanel, memoryViewer,
//   planViewer and the other viewers (app.js), openMemory, openPlan,
//   markOpenNote (plans-memory-view.js), viewHistory, viewHistoryStep,
//   goInViewHistory (view-history.js), closeNoteGraph (note-graph-view.js),
//   takeViewTurn (view-turn.js), copyText (copy-text.js)

const BACK_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg>';
const FORWARD_ICON = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6"/></svg>';

let openedNote = null; // { kind, path, title }: the last note or plan that came on screen. It is what the plan or memory viewer shows, when one of them is.
const FILES_AT_ONCE = 32; // what main takes in one call (terminal-file-links.js)
const noteNavs = []; // the two buttons of each toolbar: { el, back, forward }

const noteEl = (tag, className, text) => {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
};

/** Back and forward through what the window showed, for the toolbar of a note. */
function addNoteNav(toolbar) {
  const button = (icon, label, n, run) => {
    const el = noteEl('button', 'fp-toolbar-btn fp-icon-btn');
    el.type = 'button';
    el.innerHTML = icon;
    if (window.KeyTitles) window.KeyTitles.put(el, label, 'back', n); else el.title = label;
    el.setAttribute('aria-label', label);
    el.addEventListener('click', run);
    return el;
  };
  const nav = {
    el: noteEl('span', 'note-nav'),
    back: button(BACK_ICON, 'Back', 0, () => goInViewHistory(-1)),
    forward: button(FORWARD_ICON, 'Forward', 1, () => goInViewHistory(1)),
  };
  nav.el.append(nav.back, nav.forward);
  toolbar.el.insertBefore(nav.el, toolbar.el.firstChild);
  noteNavs.push(nav);
}

function updateNoteNav() {
  if (!noteNavs.length) return;
  const [back, forward] = [viewHistory.can(-1), viewHistory.can(1)];
  for (const nav of noteNavs) {
    nav.back.disabled = !back;
    nav.forward.disabled = !forward;
    nav.el.style.display = back || forward ? '' : 'none';
  }
}

// ── The links of one open note ──────────────────────────────────────

/**
 * What is under a note, and its links once main has said where they lead.
 *   previewEl   where the rendered note is
 *   note()      { path, text } of what is open, or null
 *   files       for a panel that opens other files too: { find(references), open(target) }.
 *               Without it a link to a file that is no note leads nowhere.
 */
class NoteLinks {
  constructor(previewEl, note, files = null) {
    this.previewEl = previewEl;
    this.note = note;
    this.files = files;
    this.asked = 0;
    this.shown = '';
    this.el = noteEl('div', 'note-foot');
    this.list = noteEl('div', 'note-foot-list');
    this.said = noteEl('div', 'note-foot-said');
    this.said.setAttribute('role', 'status');
    this.el.append(this.list, this.said);
    this.el.style.display = 'none';
    previewEl.tabIndex = 0; // so that the arrow keys scroll it
    previewEl.addEventListener('click', (e) => this.onClick(e));
    // The middle button would open the address in a window of its own.
    previewEl.addEventListener('auxclick', (e) => { if (this.linkAt(e)) e.preventDefault(); });
  }

  /** The link that was clicked, or null for one that leads to the web. `other`: the address of one that leads to neither a note nor the web. */
  linkAt(e) {
    const anchor = e.target.closest?.('a[href]');
    const href = anchor && anchor.getAttribute('href');
    if (!href || /^(?:https?|mailto):/i.test(href)) return null;
    // Followed, it would be read against the app's own page: "index.html" loads the window anew.
    if (href[0] !== '#') return { anchor, other: href };
    const link = window.NoteMarkup.parseHref(href);
    if (link) return { anchor, ...link };
    let heading = href.slice(1);
    try { heading = decodeURIComponent(heading); } catch { /* as it is written */ }
    return { anchor, key: '', heading };
  }

  async onClick(e) {
    const link = this.linkAt(e);
    if (!link) return;
    if (link.other && this.files && window.FileRefs.parseLink(link.other)) return; // file-refs.js opens it
    e.preventDefault();
    this.say('');
    const { anchor, key, heading, other } = link;
    if (other) { this.say(`“${other}” is not opened. Links from here lead to web pages and, by a relative path, to other notes.`); return; }
    if (!key) {
      if (!showHeading(this.previewEl, heading)) this.say(`This note has no heading “${heading}”.`);
      return;
    }
    const open = this.note();
    let targets;
    try { targets = (await window.api.getNoteLinks(open.path, [key])).links[0][1]; } catch { targets = null; }
    if (this.note()?.path !== open.path) return;
    const [file] = targets && !targets.length ? await this.findFiles([key]) : [];
    if (this.note()?.path !== open.path) return;
    if (file) { this.files.open({ filePath: file, ...(heading ? { anchor: heading } : {}) }); return; }
    if (!targets) this.say('Where this link leads could not be read.');
    else if (!targets.length) this.say(`“${key.slice(2)}” leads nowhere: no such note is known.`);
    else if (targets.length === 1) openNote(targets[0], { heading, focus: true });
    else chooseNote(anchor, targets, (target) => openNote(target, { heading, focus: true }));
  }

  /** The files that links by a path lead to when they are none of the notes, one for each key, or undefined. */
  async findFiles(keys) {
    if (!this.files) return [];
    const paths = keys.map((key) => (key.startsWith('f:') ? key.slice(2) : ''));
    const wanted = [...new Set(paths.filter(Boolean))];
    const found = new Map();
    for (let i = 0; i < wanted.length; i += FILES_AT_ONCE) {
      const some = wanted.slice(i, i + FILES_AT_ONCE);
      const answers = await this.files.find(some).catch(() => null);
      some.forEach((reference, n) => found.set(reference, answers?.[n]?.filePath));
    }
    return paths.map((reference) => found.get(reference));
  }

  say(text) {
    this.said.textContent = text;
    this.showFoot();
  }

  showFoot() { this.el.style.display = this.said.textContent || this.shown ? '' : 'none'; }

  /** Asks main where the links of the open note lead, marks them, and lists what links here. */
  async refresh() {
    const asked = ++this.asked;
    const open = this.note();
    if (!open) { this.clear(); return; }
    const links = window.NoteMarkup.findLinks(open.text).filter((l) => l.key);
    let answer;
    try { answer = await window.api.getNoteLinks(open.path, [...new Set(links.map((l) => l.key))]); } catch { return; }
    if (asked !== this.asked || this.note()?.path !== open.path) return;
    const targets = new Map(answer.links);
    // A link to another file of the project: it is there, and opens, but is no note.
    const others = [...targets].filter(([, found]) => !found.length).map(([key]) => key);
    const files = await this.findFiles(others);
    if (asked !== this.asked || this.note()?.path !== open.path) return;
    others.forEach((key, i) => { if (files[i]) targets.set(key, [{ title: files[i].split(/[\\/]/).pop(), where: files[i] }]); });
    // Before everything was read once, a link without a target may still get one.
    const isSure = answer.known && !answer.reading;
    for (const anchor of this.previewEl.querySelectorAll('a[href]')) {
      const link = window.NoteMarkup.parseHref(anchor.getAttribute('href'));
      const found = link && link.key ? targets.get(link.key) : null;
      if (!found) continue;
      const isDead = !found.length && isSure;
      anchor.classList.add('note-link');
      anchor.classList.toggle('note-link-dead', isDead);
      if (isDead) anchor.title = 'Leads nowhere: no such note is known.';
      else if (found.length > 1) anchor.title = `${found.length} notes match. Choose one.`;
      else anchor.title = found.length ? `${found[0].title} (${found[0].where})` : '';
    }
    const dead = isSure ? links.filter((l) => !targets.get(l.key)?.length) : [];
    this.showLists(answer, [...new Map(dead.map((l) => [l.key, l.key.slice(2)])).values()]);
  }

  showLists({ backlinks, backlinkCount }, dead) {
    const shown = JSON.stringify([backlinks, dead]);
    if (shown === this.shown) return; // a repaint would take the keyboard off a button
    this.shown = shown;
    const row = (title, className) => {
      const el = noteEl('div', 'note-foot-row');
      const value = noteEl('span', className);
      el.append(noteEl('span', 'note-foot-title', title), value);
      this.list.append(el);
      return value;
    };
    this.list.replaceChildren();
    const from = backlinkCount ? row(`Linked from ${backlinkCount}`, 'note-foot-links') : null;
    for (const note of backlinks) {
      const button = noteEl('button', 'note-foot-link', note.title);
      button.type = 'button';
      button.title = `${note.title} (${note.where})`;
      button.addEventListener('click', () => openNote(note, { focus: true }));
      from.append(button);
    }
    if (backlinkCount > backlinks.length) from.append(noteEl('span', '', `and ${backlinkCount - backlinks.length} more`));
    if (dead.length) {
      row(`${window.NoteList.plural(dead.length, 'link leads', 'links lead')} nowhere`, 'note-foot-dead')
        .textContent = dead.slice(0, 50).join(', ') + (dead.length > 50 ? ` and ${dead.length - 50} more` : '');
    }
    this.showFoot();
  }

  clear() {
    this.asked++;
    this.shown = '';
    this.list.replaceChildren();
    this.said.textContent = '';
    this.showFoot();
  }
}

/** Scrolls a rendered note to a heading. False: it has no such one. */
function showHeading(previewEl, heading) {
  const slug = window.NoteMarkup.headingSlug(heading);
  const found = slug && [...previewEl.querySelectorAll('h1, h2, h3, h4, h5, h6')].find((h) => window.NoteMarkup.headingSlug(h.textContent) === slug);
  // Not scrollIntoView: that also moves the page around the note, and its toolbar out of the window.
  if (found) previewEl.scrollTop += found.getBoundingClientRect().top - previewEl.getBoundingClientRect().top;
  return !!found;
}

/** A list under a link that several notes match. Escape, or a click elsewhere, closes it. */
function chooseNote(anchor, notes, choose) {
  document.querySelector('.note-choice')?.remove();
  const menu = noteEl('div', 'note-choice');
  menu.setAttribute('role', 'menu');
  let isOpen = true;
  const close = () => { // taking the button with the keyboard away closes it once more
    if (!isOpen) return;
    isOpen = false;
    menu.remove();
  };
  menu.setAttribute('aria-label', 'Several notes match this link');
  const buttons = notes.map((note) => {
    const button = noteEl('button', 'note-choice-item', note.title);
    button.type = 'button';
    button.setAttribute('role', 'menuitem');
    button.append(noteEl('span', 'note-choice-where', note.where));
    button.addEventListener('click', () => { close(); choose(note); });
    return button;
  });
  menu.append(...buttons);
  menu.addEventListener('keydown', (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (step) buttons[(buttons.indexOf(document.activeElement) + step + buttons.length) % buttons.length].focus();
    else if (e.key === 'Escape') { close(); anchor.focus(); } else return;
    e.preventDefault();
    e.stopPropagation();
  });
  menu.addEventListener('focusout', (e) => { if (!menu.contains(e.relatedTarget)) close(); });
  document.body.append(menu);
  const box = anchor.getBoundingClientRect();
  menu.style.left = `${Math.max(8, Math.min(box.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  menu.style.top = `${box.bottom + 4 + menu.offsetHeight > window.innerHeight ? Math.max(8, box.top - menu.offsetHeight - 4) : box.bottom + 4}px`;
  buttons[0].focus();
}

// ── Drawing a note ──────────────────────────────────────────────────

/** As every other preview of a file (drawMarkdownPreview in viewer-toolbar.js), with the links between notes as links. */
const noteHtml = (text) => window.renderFilePreview(text, window.NoteMarkup.rewriteLinks);

function drawNote(previewEl, html) {
  previewEl.innerHTML = html;
  for (const cell of previewEl.querySelectorAll('.front-matter td')) linkFrontMatter(cell);
  window.renderDiagrams?.(previewEl);
}

/** The front matter is shown as it is written; what is a link in it can be followed all the same. */
function linkFrontMatter(cell) {
  const text = cell.textContent;
  const links = window.NoteMarkup.findLinks(text).filter((link) => link.label !== null);
  if (!links.length) return;
  const pieces = [];
  let at = 0;
  for (const { key, heading, from, to, label } of links) {
    const anchor = noteEl('a', '', label);
    anchor.setAttribute('href', window.NoteMarkup.linkHref(key, heading));
    pieces.push(text.slice(at, from), anchor);
    at = to;
  }
  cell.replaceChildren(...pieces, text.slice(at));
}

// ── The memory notes: an editor with a preview ──────────────────────

/** The ViewerPanel of the memory notes. Its preview has the links between notes, and what links here is under it. */
class NotePanel extends window.ViewerPanel {
  constructor(container, opts) {
    super(container, opts);
    this.links = new NoteLinks(this.previewEl, () => (this.filePath ? { path: this.filePath, text: this.getContent() } : null), this.refs && {
      find: (references) => window.api.resolveTerminalFiles(references, { ...this._linkContext(), mode: 'link' }),
      open: (target) => this.openLinked(target),
    });
    container.appendChild(this.links.el);
    addNoteNav(this.toolbar);
  }

  open(title, filePath, ...rest) {
    if (filePath !== this.filePath) this.links.clear();
    super.open(title, filePath, ...rest);
    this.links.refresh();
  }

  _togglePreview(how) {
    super._togglePreview(how);
    this.links.refresh();
  }

  _loadDisk(text) {
    super._loadDisk(text);
    this.links.refresh();
  }

  _drawPreview(text) { drawNote(this.previewEl, noteHtml(text)); }
}

// ── The read-only notes ─────────────────────────────────────────────

/** Knowledge files and handoffs, in the place of the memory notes. Made when the first one is opened. */
let noteReader = null;

/** An image is shown as its description: its address would be read against the app's own folder. (The sanitizer wrote each tag and escaped the values.) */
const readOnlyHtml = (text) => noteHtml(text).replace(/(<img\b[^>]*?) src="[^"]*"/g, '$1');

function createNoteReader(container) {
  const el = noteEl('div', 'note-reader');
  const toolbar = createViewerToolbar({ copyPath: true, copyContent: true });
  const chip = noteEl('span', 'note-readonly', 'Read only');
  chip.title = 'Switchboard shows this file and never writes it.';
  toolbar.titleEl.after(chip);
  addNoteNav(toolbar);
  const words = noteEl('div', 'note-words');
  words.setAttribute('role', 'status');
  const previewEl = noteEl('div', 'markdown-preview');
  let open = null; // { path, text, isGone } on screen
  const links = new NoteLinks(previewEl, () => open);
  el.append(toolbar.el, words, previewEl, links.el);
  container.append(el);
  toolbar.copyPathBtn.addEventListener('click', async () => {
    if (open && await copyText(open.path)) toolbar.flashCopyPath(); // copy-text.js says it when not
  });
  toolbar.copyContentBtn.addEventListener('click', async () => {
    if (open && await copyText(open.text)) toolbar.flashCopyContent();
  });

  const say = (text) => { words.textContent = text; words.style.display = text ? '' : 'none'; };

  /** Reads the file and shows it, or says why not. A file that is on screen keeps its place. */
  async function load(path, title) {
    const again = open?.path === path && !open.isGone;
    if (!again) {
      open = { path, text: '' };
      previewEl.replaceChildren();
      links.clear();
      toolbar.setTitle(title);
      toolbar.setPath(path);
      say('This note is being read.');
    }
    let note;
    try { note = await window.api.readNote(path); } catch (err) { note = { ok: false, error: err.message }; }
    if (open?.path !== path) return;
    if (!note.ok) {
      open.text = '';
      previewEl.replaceChildren();
      links.clear();
      say(note.error);
      return;
    }
    toolbar.setTitle(note.title);
    say(note.notUtf8 ? 'This file is not UTF-8 text. Letters that could not be read are shown as \uFFFD.' : '');
    if (!again || note.content !== open.text || !previewEl.firstChild) {
      const { scrollTop } = previewEl;
      open.text = note.content;
      drawNote(previewEl, readOnlyHtml(note.content));
      for (const image of previewEl.querySelectorAll('img')) image.replaceWith(noteEl('span', 'note-image', `${image.alt || 'Picture'} (not shown here)`));
      window.decorateRendered?.(previewEl); // a panel does it itself (_afterMarkdown)
      previewEl.scrollTop = again ? scrollTop : 0;
    }
    if (!note.content.trim()) say('This file is empty.');
    links.refresh();
  }

  /** A memory note or a plan that was deleted. Its own editor would be empty, and a save there would make a new file. */
  function showGone(path, title) {
    open = { path, text: '', isGone: true };
    previewEl.replaceChildren();
    links.clear();
    toolbar.setTitle(title);
    toolbar.setPath(path);
    say('This file is no longer there.');
  }

  return {
    el, previewEl, load, showGone,
    isGone: () => !!open?.isGone,
    show() { container.classList.add('shows-reader'); },
    hide() { container.classList.remove('shows-reader'); },
    isShown: () => container.classList.contains('shows-reader'),
    path: () => open?.path,
    text: () => open?.text || '',
    refresh: () => (open ? load(open.path) : undefined),
  };
}

// ── Opening, and the place in a note ───────────────────────────────────────

const isNoteShown = (el) => el.style.display !== 'none' && el.offsetParent !== null;

/** Whether the words that a memory note or a plan is gone stand in its place. */
const isShownGone = (note) => !!noteReader?.isShown() && noteReader.isGone() && noteReader.path() === note.path;

/** The opened note if it is on screen now: { note, previewEl, panel }, else null. */
function noteOnScreen() {
  const note = openedNote;
  if (!note) return null;
  if (note.kind === 'plan' && !isShownGone(note)) {
    return isNoteShown(planViewer) && planPanel.filePath === note.panelPath ? { note, panel: planPanel, previewEl: planPanel.previewEl } : null;
  }
  if (!isNoteShown(memoryViewer)) return null;
  if (noteReader?.isShown()) return noteReader.path() === note.path ? { note, panel: null, previewEl: noteReader.previewEl, text: noteReader.text() } : null;
  return memoryPanel.filePath === note.path ? { note, panel: memoryPanel, previewEl: memoryPanel.previewEl } : null;
}

/** Where the reader is: the link that has the keyboard, and how far down, or the first line in the editor. */
function placeInNote() {
  const open = noteOnScreen();
  if (!open) return undefined;
  const { panel, previewEl } = open;
  if (panel && !panel.previewMode) {
    const view = panel.editorView;
    return view ? { line: view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from).number } : undefined;
  }
  return { top: previewEl.scrollTop, link: [...previewEl.querySelectorAll('a[href]')].indexOf(document.activeElement) };
}

function goToPlace(place, focus) {
  const open = noteOnScreen();
  if (!open) return;
  const { panel, previewEl } = open;
  if (panel && !panel.previewMode) {
    const view = panel.editorView;
    if (view && place?.line) {
      const at = view.state.doc.line(Math.min(place.line, view.state.doc.lines)).from;
      // Not the editor's scrollIntoView, which moves the page around it as well. Twice: how high the
      // lines above are is only guessed until they were drawn.
      const go = () => { view.scrollDOM.scrollTop = view.lineBlockAt(at).top; };
      go();
      requestAnimationFrame(() => { if (panel.editorView === view) go(); });
    }
    if (focus) view?.focus();
    return;
  }
  if (place?.top !== undefined) previewEl.scrollTop = place.top;
  if (focus) (previewEl.querySelectorAll('a[href]')[place?.link] || previewEl).focus({ preventScroll: true });
}

function goToHeading(heading) {
  const open = noteOnScreen();
  if (!open) return;
  if (!open.panel || open.panel.previewMode) { showHeading(open.previewEl, heading); return; }
  const slug = window.NoteMarkup.headingSlug(heading);
  const line = open.panel.getContent().split('\n').findIndex((l) => /^#{1,6}\s/.test(l) && window.NoteMarkup.headingSlug(l) === slug);
  if (line >= 0) open.panel.goTo(line + 1);
}

let planHasNav = false;
let noteOpening = Promise.resolve();

const nameOfPath = (path) => path.split(/[\\/]/).pop();

/** What the history of the window keeps of a note (view-history.js). tab: the one it was opened from. */
function viewOfNote(note) {
  const isPlan = note.kind === 'plan';
  const tabs = isPlan ? ['plans', 'memory', 'sessions'] : ['memory', 'sessions'];
  return {
    kind: isPlan ? 'plan' : 'memory', id: isPlan ? nameOfPath(note.path) : note.path,
    tab: tabs.includes(activeTab) ? activeTab : tabs[0], note,
  };
}

/**
 * Shows a note: { kind, path, title }, as main or the list gave it.
 *   heading   go there
 *   focus     the keyboard goes into the note; without it, it stays in the list
 *   find      the words of the search that listed it: go to where they stand (note-hit.js)
 *   line      go to this line of the file
 *   step      { place }: a step back or forward, to where the reader was
 * One at a time, and of several asked for meanwhile only the last. False: it did not come on screen.
 */
function openNote(note, options = {}) {
  return viewHistory.during(() => showNote(note, options), viewOfNote(note));
}

function showNote(note, { heading = '', focus = false, find = [], line = 0, step = null }) {
  const stillWanted = takeViewTurn(); // now: what the user asks for while another note is on its way comes after this
  closeNoteGraph({ focus: false }); // it is over the place of the note
  note = { ...note };
  const toReader = () => {
    openedNote = note;
    noteReader = noteReader || createNoteReader(memoryViewer);
    showMemoryViewer(true);
    markOpenNote();
  };
  const run = async () => {
    if (!stillWanted()) return false;
    let isThere = true;
    if (note.kind === 'memory') {
      isThere = await openMemory({ filePath: note.path, filename: nameOfPath(note.path), name: window.NoteMarkup.skillOf(note.path) }, stillWanted);
    } else if (note.kind === 'plan') {
      if (!planHasNav) addNoteNav(planPanel.toolbar);
      planHasNav = true;
      isThere = await openPlan({ filename: nameOfPath(note.path), title: note.title }, stillWanted);
      if (isThere) note.panelPath = planPanel.filePath;
    } else {
      toReader();
      await noteReader.load(note.path, note.title);
    }
    if (isThere === undefined) return false; // what was on screen still is
    openedNote = note;
    if (!isThere) {
      toReader();
      noteReader.showGone(note.path, note.title);
    } else if (note.kind === 'plan') noteReader?.hide();
    if (!stillWanted()) return true;
    markOpenNote();
    if (step) goToPlace(step.place, focus);
    else {
      if (focus) goToPlace(undefined, true);
      if (heading) goToHeading(heading);
      else if (line) window.NoteHit.showLine(noteOnScreen(), line);
      else if (find.length) window.NoteHit.show(noteOnScreen(), find);
    }
    return true;
  };
  noteOpening = noteOpening.then(run).catch((err) => { console.error('[notes] could not open a note:', err); return false; });
  return noteOpening;
}

// The window's own handler leaves Alt+Left and Alt+Right to a text field. The editor of a note is one,
// and going back through notes would end at the first that has it. It must not move the cursor as well.
document.addEventListener('keydown', (e) => {
  const step = viewHistoryStep(e, { anywhere: true });
  // On a Mac this is how one moves by words in a text.
  if (!step || !e.target.isContentEditable || window.api.platform === 'darwin') return;
  const isIn = (panel) => !!panel?.editorEl?.contains(e.target);
  // One that was just left is hidden, and has the keyboard until the next picture is drawn: a second key right after the first was lost.
  const isLeft = [memoryPanel, planPanel].some(isIn) && !e.target.getClientRects().length;
  if (!isLeft && !isIn(noteOnScreen()?.panel)) return;
  e.preventDefault();
  e.stopPropagation();
  if (!e.repeat) goInViewHistory(step);
}, true);

/** Main says that notes have changed: what is open is read again, or its links are. */
function refreshOpenNote() {
  if (noteReader?.isShown() && noteReader.isGone()) {
    if (noteOnScreen()) openNote(openedNote, { step: {} }); // it may be back
  } else if (noteReader?.isShown()) noteReader.refresh();
  else if (memoryPanel.filePath) memoryPanel.links.refresh();
}
