// --- The Notes page: its list, and the editors of a plan and of a memory file ---
// Depends on globals: cachedPlans, planPanel, planViewer,
// memoryContent, memoryPanel, memoryViewer, placeholder, terminalArea,
// statsViewer, settingsViewer, jsonlViewer, sessionMap (app.js)
// Depends on: formatDate, shortProjectPath (utils.js), needEditor (editor-load.js),
// takeViewTurn (view-turn.js), withSearchLine, searchStatusText (search-view.js), note-markup.js,
// note-list.js, note-view.js, SettingsFind (settings-find.js), clickTab (view-history.js)

let currentPlanContent = "";
let currentPlanFilePath = "";
let currentPlanFilename = "";
let cachedMemoryData = { global: { files: [] }, projects: [] };
let currentMemoryFilePath = null;

// --- Plans ---
// Through openNote() (note-view.js), which keeps the way back. Answers true when it is on screen,
// false when the file is gone, and nothing when it was not opened: that was said, or it is not wanted any more.
async function openPlan(plan, stillWanted = takeViewTurn()) { // the first one waits for the editor
  const [result, noEditor] = await Promise.all([window.api.readPlan(plan.filename), needEditor()]);
  if (!stillWanted()) return undefined;
  // Deleted or renamed, with typed text in it that is not saved: that is shown, as of a memory file.
  const isKept = result.missing && !!plan.path && planPanel.holdsUnsaved(plan.path);
  if (result.missing && !isKept) return false;
  const error = noEditor || (!isKept && result.error);
  if (error) { await alertDialog(error, { title: plan.title }); return undefined; }
  currentPlanContent = result.content;
  currentPlanFilePath = isKept ? plan.path : result.filePath;
  currentPlanFilename = plan.filename;

  // Hide everything else, the message history of a session too, show plan viewer
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  planViewer.style.display = 'flex';

  if (isKept) planPanel.openKept(plan.title, plan.path);
  else if (holdsFile(planPanel, currentPlanFilePath, currentPlanContent)) planPanel.isThere();
  else {
    planPanel.open(plan.title, currentPlanFilePath, currentPlanContent, { notUtf8: result.notUtf8 });
  }
  window.PlanSession?.show(plan.filename); // plan-session.js
  return true;
}

/** Still in the panel as it is on disk: opened anew it would lose its undo history and its place. */
const holdsFile = (panel, filePath, content) => !!filePath && panel.filePath === filePath && !panel.viewingLink() && panel.fileText() === window.TextBase.plainText(content);

function hideAllViewers() {
  closeNoteGraph({ focus: false });
  planViewer.style.display = 'none';
  statsViewer.style.display = 'none';
  memoryViewer.style.display = 'none';
  settingsViewer.style.display = 'none';
  jsonlViewer.style.display = 'none';
  globalThis.AskPage?.hide();
  globalThis.FolderPage?.hide();
  globalThis.ProjectsOverview?.hide();
  globalThis.ChangesPage?.hide();
  terminalArea.style.display = '';
}

function hidePlanViewer() {
  hideAllViewers();
}

// --- The list ---
//
// The memory files (get-memories), the plans (get-plans) and, read only, the
// knowledge folders and handoffs (get-notes). The buttons over it choose a kind.
// What is listed, and every state in words, is note-list.js; opening a note is
// note-view.js. The list never touches an editor: what is typed there stays.

// --- The kind ---

const NOTE_KIND_KEY = 'noteKind';      // in localStorage: the kind the user chose
const NOTE_ROWS = 50;                  // at first; more with each "Show more"
const MORE_NOTE_ROWS = 100;

let noteKind = window.NoteList.isNoteKind(localStorage.getItem(NOTE_KIND_KEY)) ? localStorage.getItem(NOTE_KIND_KEY) : 'all';
let noteRowsShown = NOTE_ROWS;

/** A search looks through all kinds and begins with all of them; what was chosen before it is back after it. */
const noteKindShown = () => memorySearch?.kind || searchUnderWay?.kind || noteKind;

function drawNoteKind() {
  if (!memorySearch) noteRowsShown = NOTE_ROWS;
  memoryContent.scrollTop = 0;
  drawMemories();
  window.FirstStart?.show();
}

/** The user chose it. In a search it is for that search. */
function chooseNoteKind(kind) {
  if (memorySearch) memorySearch.kind = kind;
  else if (searchUnderWay) searchUnderWay.kind = kind; // its answer comes in a moment
  else {
    noteKind = kind;
    localStorage.setItem(NOTE_KIND_KEY, kind);
  }
  drawNoteKind();
}

/** The Notes page with this kind, for a way that leads there. What the user chose is there again in the next window. */
function showNotes(kind) {
  clickTab('memory');
  if (memorySearch || searchUnderWay || kind === noteKind || !window.NoteList.isNoteKind(kind)) return;
  noteKind = kind;
  drawNoteKind();
}

function buildNoteKinds() {
  const box = document.getElementById('note-kinds');
  if (!box) return;
  for (const { id, label } of window.NoteList.NOTE_KINDS) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.kind = id;
    button.textContent = label;
    if (id === 'all') button.setAttribute('aria-label', 'All notes');
    button.addEventListener('click', () => chooseNoteKind(id));
    box.append(button);
  }
}
buildNoteKinds();

function markNoteKind() {
  const shown = noteKindShown();
  for (const button of document.querySelectorAll('#note-kinds button')) button.setAttribute('aria-pressed', String(button.dataset.kind === shown));
}

/** The page was opened (true) or left: the choice is part of it. */
function showNoteKinds(on) {
  document.getElementById('note-kinds').hidden = !on;
}

// --- What is listed ---

const MEMORY_GROUPS_KEY = 'memoryGroups'; // in localStorage: which groups the user opened or closed
const MOST_GROUPS_KEPT = 500;

let shownNotes = null;                 // get-notes' answer; null: on its way; 'failed'
let memoryState = null;                // null until the first get-memories; then 'ok' or 'failed'
let plansState = null;                 // the same for get-plans
let memorySearch = null;               // { query, titlesOnly, ids, lines, words, find, instead, failed, reading, open, kind } while the list is a search's
let searchUnderWay = null;             // the same of the search that waits for its answer
let placeBeforeSearch = 0;             // how far the list was scrolled
let notesChanges = 0;                  // counts what main tells
let memoryDeadLinks = new Map();       // path → how many links in it lead nowhere

function readMemoryGroups() {
  try { return new Map(JSON.parse(localStorage.getItem(MEMORY_GROUPS_KEY))); } catch { return new Map(); }
}
const memoryGroups = readMemoryGroups();

function keepMemoryGroup(key, isOpen) {
  memoryGroups.set(key, isOpen);
  // Added to what is there now: another window may have written since this one read it.
  const kept = readMemoryGroups();
  kept.delete(key);
  kept.set(key, isOpen);
  localStorage.setItem(MEMORY_GROUPS_KEY, JSON.stringify([...kept].slice(-MOST_GROUPS_KEPT)));
}

async function readMemoryFiles() {
  try {
    cachedMemoryData = await window.api.getMemories();
    memoryState = 'ok';
  } catch { memoryState = memoryState === 'ok' ? 'ok' : 'failed'; }
}

async function readPlans() {
  try {
    cachedPlans = await window.api.getPlans();
    plansState = 'ok';
  } catch { plansState = plansState === 'ok' && cachedPlans.length ? 'ok' : 'failed'; } // else it would say that there are none
}

async function readNotes(fresh) {
  try {
    shownNotes = await window.api.getNotes(fresh);
    memoryDeadLinks = new Map(shownNotes.dead);
  } catch { shownNotes = shownNotes || 'failed'; }
}

/** All that is listed, for a search that is drawn right after. */
const readNoteLists = (fresh) => Promise.all([readMemoryFiles(), readPlans(), readNotes(fresh)]);

async function loadMemoryFiles() {
  await readMemoryFiles();
  drawMemories();
  window.FirstStart?.show();
}

async function loadPlans() {
  await readPlans();
  drawMemories();
  window.FirstStart?.show();
}

async function loadNotes(fresh) {
  await readNotes(fresh);
  drawMemories();
}

/** The page was opened. */
function loadMemories() {
  renderMemories();
  return Promise.all([loadMemoryFiles(), loadPlans(), loadNotes(true)]);
}

window.api.onNotesChanged?.((what) => {
  if (typeof activeTab === 'undefined') return; // app.js has not run yet: this window shows nothing that could be old
  notesChanges++;
  if (activeTab === 'memory') {
    if (what.memory) loadMemoryFiles();
    if (what.plans) loadPlans();
    Promise.resolve(loadNotes(false)).then(searchNotesAgain);
  }
  refreshOpenNote();
});

/** A search that came before all notes were read is made again once they are. What the user chose and opened in it stays. */
function searchNotesAgain() {
  const search = memorySearch;
  if (!search?.reading || !shownNotes || shownNotes === 'failed' || shownNotes.reading) return undefined;
  return searchMemories(search.query, search.titlesOnly, () => memorySearch === search && activeTab === 'memory');
}

/** The whole list; the search is over. */
function renderMemories() {
  const wasElsewhere = !!memorySearch || !!searchUnderWay?.kind;
  memorySearch = null;
  searchUnderWay = null;
  drawMemories();
  if (wasElsewhere) memoryContent.scrollTop = placeBeforeSearch;
}

/** The files that the lists have. */
function listedNotes() {
  const notes = shownNotes && shownNotes !== 'failed' ? [shownNotes.handoffs, ...shownNotes.folders] : [];
  const memory = [cachedMemoryData.global, ...cachedMemoryData.projects];
  return new Set([...memory.flatMap(({ files }) => files.map((file) => file.filePath)), ...cachedPlans.map((plan) => plan.path), ...notes.flatMap(({ files }) => files.map((file) => file.path))]);
}

/** isCurrent(): the search box still asks for this (searchVersion in app.js). */
async function searchMemories(query, titlesOnly, isCurrent) {
  const search = { query, titlesOnly, ids: new Set(), lines: {}, words: [], open: new Map(), kind: searchUnderWay?.kind || null };
  if (!memorySearch && !searchUnderWay) placeBeforeSearch = memoryContent.scrollTop;
  searchUnderWay = search;
  const changes = notesChanges;
  try {
    const { ids, lines = {}, words = [], instead, reading } = await window.api.searchNotes(query, titlesOnly);
    let listed = listedNotes();
    if (ids.some((id) => !listed.has(id)) && isCurrent()) { // written since the lists were read
      await readNoteLists(false);
      listed = listedNotes();
    }
    Object.assign(search, { ids: new Set(ids.filter((id) => listed.has(id))), lines, words, instead, reading: !!reading, find: titlesOnly ? [] : words });
  } catch (err) {
    console.error('[search] the notes could not be searched', err);
    search.failed = true;
  }
  if (!isCurrent()) return;
  await searchAlsoWithList(); // search-also.js: the sessions that match stand over the list
  if (!isCurrent()) return;
  if (searchUnderWay === search) searchUnderWay = null;
  // What was clicked while this was on its way counts.
  search.kind = memorySearch?.kind || search.kind || 'all';
  const isSame = memorySearch?.query === query && memorySearch.titlesOnly === titlesOnly;
  if (isSame) search.open = memorySearch.open;
  memorySearch = search;
  drawMemories();
  if (!isSame) memoryContent.scrollTop = 0; // the best is on top
  // That there is none, or that it failed, is said in the list.
  showSearchStatus([
    search.ids.size && searchStatusText({ found: search.ids.size, noun: 'note', instead: search.instead }),
    search.reading && 'Notes are still being read, more may be found.',
  ].filter(Boolean).join(' '));
  if (search.reading && changes !== notesChanges) { // the end of the reading may have been told meanwhile
    await readNotes(false);
    await searchNotesAgain();
  }
}

// --- A note that is gone, with typed text that was never saved ---
//
// Its row stays where it was until the text is saved or thrown away: there would be no other way
// to the text. The text itself outlives the app (unsaved-reload.js), and so does what its row says.

const UNSAVED_NOTES_KEY = 'unsavedNotes'; // in localStorage: path → { kind, file, group } of notes in which something was typed
const MOST_UNSAVED_NOTES = 100;           // the newest; whether there still is text is asked each time
let lastTyped = '';

const readUnsavedNotes = () => { try { return new Map(JSON.parse(localStorage.getItem(UNSAVED_NOTES_KEY))); } catch { return new Map(); } };

/** For the two panels of app.js. */
function notePanelOpts(kind) {
  const panel = () => (kind === 'plan' ? planPanel : memoryPanel);
  return {
    onDirtyChange: (isDirty) => noteTyped(kind, panel(), isDirty),
    onThrownAway(path) {
      drawMemories();
      const title = openedNote?.path === path ? openedNote.title : path.split(/[\\/]/).pop();
      openNote({ kind, path, title }, { step: {} }); // says that it is gone
    },
  };
}

/** Runs at each key. */
function noteTyped(kind, { filePath: path, title }, isDirty) {
  if (!isDirty) { lastTyped = ''; return; }
  if (path === lastTyped) return;
  lastTyped = path;
  const row = rowOfNote(kind, path);
  const kept = readUnsavedNotes();
  if (!row && kept.has(path)) return;
  const filename = path.split(/[\\/]/).pop();
  const modified = new Date().toISOString();
  kept.delete(path); // to the end
  kept.set(path, row || { kind, file: kind === 'plan' ? { filename, path, title, modified } : { filePath: path, filename, displayPath: '', modified } });
  // Full: only the row is missing then. The text itself is kept after this (unsavedTextChanged).
  try { localStorage.setItem(UNSAVED_NOTES_KEY, JSON.stringify([...kept].slice(-MOST_UNSAVED_NOTES))); } catch { lastTyped = ''; }
}

/** What the lists have of a note. */
function rowOfNote(kind, path) {
  if (kind === 'plan') {
    const file = cachedPlans.find((plan) => plan.path === path);
    return file && { kind, file };
  }
  for (const { files, folder, shortName } of [cachedMemoryData.global, ...cachedMemoryData.projects]) {
    const file = files.find((one) => one.filePath === path);
    if (file) return { kind, file, ...(folder ? { group: { folder, shortName } } : {}) };
  }
  return undefined;
}

/** The memory files and the plans, with those that are gone and hold typed text. */
function withUnsaved(memory, plans) {
  const kept = readUnsavedNotes();
  if (!kept.size) return { memory, plans };
  const listed = listedNotes();
  const isRead = (answer) => !!answer && answer !== 'failed';
  for (const [path, { kind, file: was, group }] of kept) {
    const isPlan = kind === 'plan';
    if (listed.has(path) || !isRead(isPlan ? plans : memory)) continue;
    if (!(isPlan ? planPanel : memoryPanel).hasTyped(path) && !window.isTextLeft?.(path)) continue;
    const file = { ...was, isUnsaved: true };
    if (isPlan) { plans = [...plans, file]; continue; }
    if (!group) { memory = { ...memory, global: { files: [...memory.global.files, file] } }; continue; }
    const isThere = memory.projects.some((project) => project.folder === group.folder);
    const projects = isThere ? memory.projects : [...memory.projects, { ...group, files: [] }];
    memory = { ...memory, projects: projects.map((project) => (project.folder === group.folder ? { ...project, files: [...project.files, file] } : project)) };
  }
  return { memory, plans };
}

/** Draws the list anew, and leaves the scroll place and the keyboard where they were. */
function drawMemories() {
  const { scrollTop } = memoryContent;
  const focused = memoryContent.contains(document.activeElement) ? document.activeElement.closest('[data-row]')?.dataset.row : null;
  const kind = noteKindShown();
  const view = window.NoteList.noteView({
    kind,
    most: noteRowsShown,
    ...withUnsaved(memoryState === 'ok' ? cachedMemoryData : memoryState, plansState === 'ok' ? cachedPlans : plansState),
    notes: shownNotes,
    planWhere: planFolders(),
    openState: (key) => memoryGroups.get(key),
    search: memorySearch,
  });
  const words = (text) => {
    const el = document.createElement('div');
    el.className = 'note-list-words';
    el.textContent = text;
    return el;
  };
  const button = (text, run) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.className = 'note-list-settings';
    el.textContent = text;
    el.addEventListener('click', run);
    return el;
  };
  const all = [];
  if (view.words) all.push(words(view.words));
  if (view.others) all.push(button(`Show ${window.NoteList.plural(view.others, 'note', 'notes')} of the other kinds`, () => chooseNoteKind('all')));
  for (const section of view.sections) {
    if (section.title) {
      const title = document.createElement('div');
      title.className = 'note-list-title';
      title.setAttribute('role', 'heading');
      title.setAttribute('aria-level', '2');
      title.textContent = section.title;
      all.push(title);
    }
    if (section.words) all.push(words(section.words));
    if (section.offersSettings) all.push(button('Choose folders in Settings', () => window.SettingsFind.show('sv-knowledge')));
    for (const group of section.groups) all.push(buildMemoryGroup(group, section, words));
  }
  if (view.rows.length) {
    all.push(...newestItems(view.rows, kind));
    if (view.left) {
      const more = button(`Show more (${view.left.toLocaleString('en-US')})`, showMoreNotes);
      more.dataset.row = 'more'; // one of the rows for the keyboard, which stays on it when the list is drawn anew
      more.tabIndex = -1;
      all.push(more);
    }
    putNoteRows(all);
  } else {
    newestDrawn.clear();
    memoryContent.replaceChildren(...all);
    memoryContent.scrollTop = scrollTop;
  }
  markNoteKind();
  markOpenNote();
  const rows = memoryRows();
  const at = rows.find((row) => row.dataset.row === focused) || rows[0];
  if (at && !rows.some((row) => row.tabIndex === 0 && row !== at)) at.tabIndex = 0;
  if (at && focused != null && document.activeElement !== at) at.focus({ preventScroll: true });
}

function showMoreNotes(e) {
  const before = noteRowsShown;
  noteRowsShown += MORE_NOTE_ROWS;
  drawMemories();
  if (e.detail === 0) focusMemoryRow(memoryRows()[before]); // with the keyboard, which goes on in the list
}

/** → (plan) => the folder of the session that wrote it, or ''. Claude Code names a plan as the session (plan-session.js). */
function planFolders() {
  const wrote = new Map();
  for (const session of sessionMap.values()) {
    if (!session.slug || !session.projectPath) continue;
    const known = wrote.get(session.slug);
    if (!known || String(session.modified) > String(known.modified)) wrote.set(session.slug, session);
  }
  return (plan) => {
    const session = wrote.get(plan.filename.replace(/\.md$/i, ''));
    return session ? shortProjectPath(session.projectPath) : '';
  };
}

// --- The newest first: the rows that stay are the same elements, so nothing moves under the reader ---

const newestDrawn = new Map(); // path → { sign, item }

function newestItems(rows, kind) {
  const isTwin = window.NoteList.twins(rows.filter((row) => row.kind === 'plan'), (row) => row.title);
  const kept = new Map();
  for (const row of rows) {
    // The name of the file, where nothing else tells what it is, or two plans have one title.
    const filename = (row.kind === 'plan' && isTwin(row)) || (row.kind === 'handoff' && !row.where && kind !== 'all') ? row.path.split(/[\\/]/).pop() : '';
    const below = kind === 'all' ? '' : filename;
    const where = [row.where, kind === 'all' && filename, row.file.isUnsaved && 'unsaved text'].filter(Boolean).join(', ');
    const dead = memoryDeadLinks.get(row.path) || 0;
    const sign = JSON.stringify([kind === 'all', row.kind, row.title, where, below, row.file.error, dead]);
    const was = newestDrawn.get(row.path);
    const item = was?.sign === sign ? was.item
      : buildNote(row.kind, row.file, { below, where, source: kind === 'all' ? window.NoteList.sourceOf(row.kind) : '' });
    item.querySelector('.note-time').textContent = formatDate(new Date(row.modified));
    kept.set(row.path, { sign, item });
  }
  newestDrawn.clear();
  for (const [path, one] of kept) newestDrawn.set(path, one);
  return [...kept.values()].map((one) => one.item);
}

/** What is there already is not taken out, so the browser keeps the place when a new note comes on top. */
function putNoteRows(wanted) {
  const stays = new Set(wanted);
  for (const el of [...memoryContent.children]) if (!stays.has(el)) el.remove();
  let at = memoryContent.firstChild;
  for (const el of wanted) {
    if (el === at) at = at.nextSibling;
    else memoryContent.insertBefore(el, at);
  }
}

function buildMemoryGroup(group, section, words) {
  const el = document.createElement('div');
  el.className = 'project-group';

  // Header
  const header = document.createElement('div');
  header.className = 'project-header';
  header.dataset.row = 'group ' + group.key;
  header.setAttribute('role', 'button');
  header.tabIndex = -1;
  if (group.tooltip) header.title = group.tooltip;
  // Nearly always the group says where a file is: its place is said where that tells two files apart.
  const nameOf = (file) => file.title || file.name || file.filename;
  const isTwin = window.NoteList.twins(group.files, nameOf);

  const arrow = document.createElement('span');
  arrow.className = 'arrow';
  arrow.innerHTML = '&#9660;';
  header.appendChild(arrow);

  const nameSpan = document.createElement('span');
  nameSpan.className = 'project-name';
  nameSpan.textContent = group.label;
  header.appendChild(nameSpan);

  const countBadge = document.createElement('span');
  countBadge.className = 'memory-file-count';
  countBadge.textContent = group.count;
  header.setAttribute('aria-label', `${group.label}, ${window.NoteList.plural(group.count, 'file', 'files')}`);
  header.appendChild(countBadge);
  el.appendChild(header);

  // Files list, made when the group is opened: a knowledge folder can hold thousands.
  const filesList = document.createElement('div');
  filesList.className = 'project-sessions';
  el.appendChild(filesList);
  const show = (isOpen) => {
    el.classList.toggle('collapsed', !isOpen);
    header.setAttribute('aria-expanded', String(isOpen));
    if (!isOpen || filesList.firstChild) return;
    if (group.words) filesList.appendChild(words(group.words));
    for (const file of group.files) {
      const isFound = !!memorySearch;
      const below = { memory: isFound || isTwin(file) ? file.displayPath : '', plan: isTwin(file) ? file.filename : '', kb: file.rel, handoff: file.project ? '' : file.rel }[section.kind];
      const item = buildNote(section.kind, file, { below, where: file.isUnsaved ? 'unsaved text' : section.kind === 'handoff' ? file.project : '', source: isFound ? section.source : '' }); // a search says of each hit what it is
      filesList.appendChild(memorySearch ? withSearchLine(item, memorySearch.lines[item.dataset.filepath], memorySearch.words) : item);
    }
    for (const inner of group.groups) filesList.appendChild(buildMemoryGroup(inner, section, words));
  };
  show(group.isOpen);

  header.addEventListener('click', () => {
    const isOpen = el.classList.contains('collapsed');
    show(isOpen);
    markOpenNote();
    if (memorySearch) memorySearch.open.set(group.key, isOpen);
    else keepMemoryGroup(group.key, isOpen);
  });
  return el;
}

// --- The keyboard in the list: one row takes Tab, the arrow keys go from row to row ---

// Those of a closed group are left out by where they are. Asked whether it is seen (offsetParent), each row out of
// view is laid out for the answer, one after the other: with 300 files the page stood still for 0.2 s, and on a slow computer for 1.4.
const memoryRows = () => [...memoryContent.querySelectorAll('[data-row]:not(.project-group.collapsed .project-sessions *)')];

function focusMemoryRow(row) {
  if (!row) return;
  for (const el of memoryContent.querySelectorAll('[data-row][tabindex="0"]')) el.tabIndex = -1;
  row.tabIndex = 0;
  row.focus();
}

document.getElementById('memory-content')?.addEventListener('keydown', (e) => {
  const row = e.target;
  if (!row.dataset?.row || e.altKey || e.ctrlKey || e.metaKey) return; // a button in a row has its own keys
  const isGroup = row.hasAttribute('aria-expanded');
  const isOpen = row.getAttribute('aria-expanded') === 'true';
  const rows = memoryRows();
  const at = rows.indexOf(row);
  if (e.key === 'Enter' || e.key === ' ') { if (!e.repeat) row.click(); }
  else if (e.key === 'ArrowDown') focusMemoryRow(rows[at + 1]);
  else if (e.key === 'ArrowUp') focusMemoryRow(rows[at - 1]);
  else if (e.key === 'Home') focusMemoryRow(rows[0]);
  else if (e.key === 'End') focusMemoryRow(rows[rows.length - 1]);
  else if (e.key === 'ArrowRight' && isGroup) { if (isOpen) focusMemoryRow(rows[at + 1]); else row.click(); }
  else if (e.key === 'ArrowLeft') {
    if (isGroup && isOpen) row.click();
    else {
      const group = row.closest('.project-group');
      focusMemoryRow((isGroup ? group.parentElement.closest('.project-group') : group)?.querySelector('[data-row]'));
    }
  } else return;
  e.preventDefault();
});
// A click puts the keyboard there too.
document.getElementById('memory-content')?.addEventListener('focusin', (e) => {
  if (e.target.dataset?.row && e.target.tabIndex !== 0) focusMemoryRow(e.target);
});

/** The row of the note that is open is marked. */
function markOpenNote() {
  const path = openedNote?.path;
  for (const item of memoryContent.querySelectorAll('.memory-item')) {
    const isOpen = item.dataset.filepath === path;
    item.classList.toggle('active', isOpen);
    item.querySelector('[data-row]').ariaCurrent = isOpen ? 'true' : null;
  }
}

/** What the rows of all kinds share: { item, row, metaEl }. */
function buildNoteRow(path, title, modified, { below = '', source = '', where = '' }) {
  const item = document.createElement('div');
  item.className = 'session-item memory-item';
  item.dataset.filepath = path;
  item.title = path;

  const row = document.createElement('div');
  row.className = 'session-row';

  const info = document.createElement('div');
  info.className = 'session-info';

  const titleEl = document.createElement('div');
  titleEl.className = 'session-summary';
  titleEl.textContent = title;
  // The name and not the row: a schedule's row holds a button of its own.
  titleEl.dataset.row = 'file ' + path;
  titleEl.setAttribute('role', 'button');
  titleEl.setAttribute('aria-label', [title, source, where, below].filter(Boolean).join(', '));
  titleEl.tabIndex = -1;
  item.addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('button, [data-row]')) { e.preventDefault(); focusMemoryRow(titleEl); } });

  const pathEl = document.createElement('div');
  pathEl.className = 'session-id';
  pathEl.textContent = below;

  const metaEl = document.createElement('div');
  metaEl.className = 'session-meta';
  const dead = memoryDeadLinks.get(path);
  metaEl.textContent = [where, dead && !(source && where) && `${window.NoteList.plural(dead, 'link leads', 'links lead')} nowhere`].filter(Boolean).join(', ');

  const timeEl = document.createElement('div');
  timeEl.className = 'note-time';
  timeEl.textContent = formatDate(new Date(modified));

  info.append(titleEl, ...(below ? [pathEl] : []), metaEl); // without words it takes no line (calm-pages.css)
  row.append(info, timeEl);
  item.appendChild(row);
  return { item, row, metaEl };
}

/**
 * The row of a note.
 *   below    a line under its name, or ''
 *   source   the word for its kind, where notes of several kinds stand together
 *   where    its project or folder, behind that word
 */
function buildNote(kind, file, { below = '', source = '', where = '' } = {}) {
  const isMemory = kind === 'memory';
  const path = isMemory ? file.filePath : file.path;
  const title = isMemory ? file.name || file.filename : file.title;
  const { item, row, metaEl } = buildNoteRow(path, window.NoteList.rowName(kind, title), file.modified, { below, source, where });
  item.classList.toggle('plan-item', kind === 'plan');
  if (file.error) metaEl.textContent = `Could not be read: ${file.error}`;
  if (source) {
    const badge = document.createElement('span');
    badge.className = 'memory-source-badge';
    badge.dataset.kind = kind;
    badge.textContent = source;
    metaEl.prepend(badge);
  }
  if (isMemory && file.filename.startsWith('schedule-')) addScheduleParts(row, file);
  item.addEventListener('click', () => openNote({ kind, path, title }, { find: memorySearch?.find }));
  return item;
}

/** A schedule is not just a file to read: a sign, and a button that runs it. */
function addScheduleParts(row, file) {
  // The sign is behind the name, so that all names begin at one place.
  const icon = document.createElement('span');
  icon.className = 'memory-schedule-icon';
  icon.innerHTML = ICONS.schedule(15);
  row.appendChild(icon);

  const playBtn = document.createElement('button');
  playBtn.className = 'schedule-play-btn';
  playBtn.title = 'Run now';
  playBtn.innerHTML = '<svg width="12" height="12" viewBox="0 0 384 512" fill="currentColor" stroke="currentColor" stroke-width="0"><path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80L0 432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z"></path></svg>';
  const playIcon = '<svg width="12" height="12" viewBox="0 0 384 512" fill="currentColor" stroke="currentColor" stroke-width="0"><path d="M73 39c-14.8-9.1-33.4-9.4-48.5-.9S0 62.6 0 80L0 432c0 17.4 9.4 33.4 24.5 41.9s33.7 8.1 48.5-.9L361 297c14.3-8.7 23-24.2 23-41s-8.7-32.2-23-41L73 39z"></path></svg>';
  const spinnerIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>';
  const checkIcon = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12"/></svg>';
  playBtn.addEventListener('click', async (e) => {
    e.stopPropagation();
    playBtn.classList.add('running');
    playBtn.innerHTML = spinnerIcon;
    playBtn.title = 'Starting…';
    const result = await window.api.runScheduleNow(file.filePath);
    playBtn.classList.remove('running');
    if (result && !result.ok) {
      // Nothing was started, so the button must not say Launched.
      playBtn.innerHTML = playIcon;
      playBtn.title = 'Run now';
      console.error('Schedule run failed:', result.error);
      await alertDialog(result.error, { title: `“${file.name || file.filename}” was not run` });
      return;
    }
    playBtn.classList.add('done');
    playBtn.innerHTML = checkIcon;
    playBtn.title = 'Started';
    setTimeout(() => {
      playBtn.classList.remove('done');
      playBtn.innerHTML = playIcon;
      playBtn.title = 'Run now';
    }, 2000);
  });
  row.appendChild(playBtn);
}

// Through openNote() (note-view.js), which keeps the way back.
// Answers as openPlan(). False: there is no typed text of it to show either.
async function openMemory(file, stillWanted = takeViewTurn()) {
  const [{ content, notUtf8, missing, unlisted, error }, noEditor] = await Promise.all([window.api.readMemory(file.filePath), needEditor()]);
  if (!stillWanted()) return undefined;
  if (missing && !memoryPanel.holdsUnsaved(file.filePath)) return false;
  if (noEditor) { await alertDialog(noEditor, { title: file.filename }); return undefined; }
  // Emptied, or its project was hidden: its typed text can be seen nowhere else.
  const isKept = unlisted && memoryPanel.holdsUnsaved(file.filePath);
  if (error && !isKept) { await alertDialog(error, { title: `“${file.filename}” was not opened` }); return undefined; }
  currentMemoryFilePath = file.filePath;

  const title = file.name ? `${file.name}/${file.filename}` : file.filename;
  showMemoryViewer();
  if (missing) memoryPanel.openKept(title, file.filePath);
  else if (isKept) memoryPanel.openKept(title, file.filePath, 'unread');
  else if (holdsFile(memoryPanel, file.filePath, content)) { memoryPanel.links.refresh(); memoryPanel.isThere(); }
  else memoryPanel.open(title, file.filePath, content, { notUtf8 });
  return true;
}

/** The notes take the main area. inReader: in the read-only view (note-view.js), else in the editor. */
function showMemoryViewer(inReader = false) {
  if (inReader) noteReader.show();
  else noteReader?.hide();
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  memoryViewer.style.display = 'flex';
}
