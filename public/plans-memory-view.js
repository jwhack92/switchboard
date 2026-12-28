// --- Plans & Memory viewers ---
// Depends on globals: cachedPlans, plansContent, planPanel, planViewer,
// memoryContent, memoryPanel, memoryViewer, placeholder, terminalArea,
// statsViewer, settingsViewer, jsonlViewer (app.js)
// Depends on: formatDate (utils.js), pressable (press-keys.js), needEditor (editor-load.js),
// takeViewTurn (view-turn.js), withSearchLine, searchStatusText (search-view.js), note-markup.js,
// note-list.js, note-view.js, SettingsFind (settings-find.js)

let currentPlanContent = "";
let currentPlanFilePath = "";
let currentPlanFilename = "";
let cachedMemoryData = { global: { files: [] }, projects: [] };
let currentMemoryFilePath = null;

// --- Plans ---
async function loadPlans() {
  cachedPlans = await window.api.getPlans();
  renderPlans();
  window.FirstStart?.show();
}

/** lines, words: of a search, where each matches (search-small.js). */
function renderPlans(plans, lines = {}, words = []) {
  plans = plans || cachedPlans;
  // Written anew at each look at the tab: the place and the keyboard stay where they were.
  const { scrollTop } = plansContent;
  const focused = plansContent.contains(document.activeElement) ? document.activeElement.dataset.filename : null;
  plansContent.innerHTML = '';
  if (plans.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'plans-empty';
    empty.textContent = 'No plans yet. Claude writes them in plan mode.';
    plansContent.appendChild(empty);
    return;
  }
  const isTwin = window.NoteList.twins(plans, (plan) => plan.title);
  for (const plan of plans) {
    plansContent.appendChild(withSearchLine(buildPlanItem(plan, words, isTwin(plan)), lines[plan.filename], words));
  }
  plansContent.scrollTop = words.length ? 0 : scrollTop; // the best hit of a search is on top
  markOpenPlan();
  if (focused != null) [...plansContent.children].find((item) => item.dataset.filename === focused)?.focus({ preventScroll: true });
}

/** The row of the plan that is open is marked. */
function markOpenPlan() {
  const open = openedNote?.kind === 'plan' ? openedNote.path : null;
  for (const item of plansContent.querySelectorAll('.plan-item')) {
    const isOpen = item.dataset.filename === open;
    item.classList.toggle('active', isOpen);
    item.ariaCurrent = isOpen ? 'true' : null;
  }
}

/** isTwin: another plan has this title too, so the name of the file is said, made of words that mean nothing else. */
function buildPlanItem(plan, words = [], isTwin = false) {
  const item = document.createElement('div');
  item.className = 'session-item plan-item';
  item.dataset.filename = plan.filename;
  item.title = `${plan.title}\n${plan.filename}`;

  const row = document.createElement('div');
  row.className = 'session-row';

  const info = document.createElement('div');
  info.className = 'session-info';

  const titleEl = document.createElement('div');
  titleEl.className = 'session-summary';
  titleEl.textContent = plan.title;

  const filenameEl = document.createElement('div');
  filenameEl.className = 'session-id';
  filenameEl.textContent = plan.filename;

  const metaEl = document.createElement('div');
  metaEl.className = 'note-time';
  metaEl.textContent = formatDate(new Date(plan.modified));

  info.appendChild(titleEl);
  if (isTwin) info.appendChild(filenameEl);
  row.appendChild(info);
  row.appendChild(metaEl);
  item.appendChild(row);

  pressable(item);
  item.addEventListener('click', () => openNote({ kind: 'plan', path: plan.filename, title: plan.title }, { find: words }));
  return item;
}

// Through openNote() (note-view.js), which keeps the way back. Answers true when it is on screen,
// false when the file is gone, and nothing when it was not opened: that was said, or it is not wanted any more.
async function openPlan(plan, stillWanted = takeViewTurn()) { // the first one waits for the editor
  // Mark active in sidebar
  plansContent.querySelectorAll('.plan-item.active').forEach(el => { el.classList.remove('active'); el.ariaCurrent = null; });
  const items = plansContent.querySelectorAll('.plan-item');
  items.forEach(el => {
    if (el.dataset.filename === plan.filename) {
      el.classList.add('active');
      el.ariaCurrent = 'true';
    }
  });

  const [result, noEditor] = await Promise.all([window.api.readPlan(plan.filename), needEditor()]);
  if (!stillWanted()) return undefined;
  if (result.missing) return false;
  if (noEditor || result.error) { await alertDialog(noEditor || result.error, { title: plan.title }); return undefined; }
  currentPlanContent = result.content;
  currentPlanFilePath = result.filePath;
  currentPlanFilename = plan.filename;

  // Hide everything else, the message history of a session too, show plan viewer
  hideAllViewers();
  placeholder.style.display = 'none';
  terminalArea.style.display = 'none';
  planViewer.style.display = 'flex';

  if (!holdsFile(planPanel, currentPlanFilePath, currentPlanContent)) {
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
  terminalArea.style.display = '';
}

function hidePlanViewer() {
  hideAllViewers();
}

// --- Memory ---
//
// The memory files (get-memories) and, read only, the knowledge folders and
// handoffs (get-notes). What is listed under what, and every state in words, is
// note-list.js; opening a note is note-view.js.

const MEMORY_GROUPS_KEY = 'memoryGroups'; // in localStorage: which groups the user opened or closed
const MOST_GROUPS_KEPT = 500;

let shownNotes = null;                 // get-notes' answer; null: on its way; 'failed'
let memoryState = null;                // null until the first get-memories; then 'ok' or 'failed'
let memorySearch = null;               // { query, ids, lines, words, find, instead, failed, open } while the list is a search's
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

async function loadMemoryFiles() {
  try {
    cachedMemoryData = await window.api.getMemories();
    memoryState = 'ok';
  } catch { memoryState = memoryState === 'ok' ? 'ok' : 'failed'; }
  drawMemories();
  window.FirstStart?.show();
}

async function loadNotes(fresh) {
  try {
    shownNotes = await window.api.getNotes(fresh);
    memoryDeadLinks = new Map(shownNotes.dead);
  } catch { shownNotes = shownNotes || 'failed'; }
  drawMemories();
}

/** The tab was opened. Each source is drawn as soon as it is there. */
function loadMemories() {
  renderMemories();
  return Promise.all([loadMemoryFiles(), loadNotes(true)]);
}

window.api.onNotesChanged?.((what) => {
  if (typeof activeTab === 'undefined') return; // app.js has not run yet: this window shows nothing that could be old
  if (activeTab === 'memory') {
    if (what.memory) loadMemoryFiles();
    loadNotes(false);
  }
  refreshOpenNote();
});

/** The whole list; the search is over. */
function renderMemories() {
  memorySearch = null;
  drawMemories();
}

/** isCurrent(): the search box still asks for this (searchVersion in app.js). */
async function searchMemories(query, titlesOnly, isCurrent) {
  const search = { query, ids: new Set(), lines: {}, words: [], open: new Map() };
  try {
    const { ids, lines = {}, words = [], instead } = await window.api.searchNotes(query, titlesOnly);
    Object.assign(search, { ids: new Set(ids), lines, words, instead, find: titlesOnly ? [] : words });
  } catch (err) {
    console.error('[search] the notes could not be searched', err);
    search.failed = true;
  }
  if (!isCurrent()) return;
  await searchAlsoWithList(); // search-also.js: the sessions that match stand over the list
  if (!isCurrent()) return;
  memorySearch = search;
  drawMemories();
  // That there is none, or that it failed, is said in the list.
  showSearchStatus(search.ids.size ? searchStatusText({ found: search.ids.size, noun: 'note', instead: search.instead }) : '');
}

/** Draws the list anew, and leaves the scroll place and the keyboard where they were. */
function drawMemories() {
  const { scrollTop } = memoryContent;
  const focused = memoryContent.contains(document.activeElement) ? document.activeElement.closest('[data-row]')?.dataset.row : null;
  const sections = window.NoteList.noteSections({
    memory: memoryState === 'ok' ? cachedMemoryData : memoryState,
    notes: shownNotes,
    openState: (key) => memoryGroups.get(key),
    search: memorySearch,
  });
  const words = (text) => {
    const el = document.createElement('div');
    el.className = 'note-list-words';
    el.textContent = text;
    return el;
  };
  const all = document.createDocumentFragment();
  for (const section of sections) {
    if (section.title) {
      const title = document.createElement('div');
      title.className = 'note-list-title';
      title.setAttribute('role', 'heading');
      title.setAttribute('aria-level', '2');
      title.textContent = section.title;
      all.appendChild(title);
    }
    if (section.words) all.appendChild(words(section.words));
    if (section.offersSettings) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'note-list-settings';
      button.textContent = 'Choose folders in Settings';
      button.addEventListener('click', () => window.SettingsFind.show('sv-knowledge'));
      all.appendChild(button);
    }
    for (const group of section.groups) all.appendChild(buildMemoryGroup(group, section, words));
  }
  memoryContent.replaceChildren(all);
  memoryContent.scrollTop = scrollTop;
  markOpenNote();
  const rows = memoryRows();
  const at = rows.find((row) => row.dataset.row === focused) || rows[0];
  if (at) at.tabIndex = 0;
  if (at && focused != null) at.focus({ preventScroll: true });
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
  const nameOf = (file) => file.name || file.filename;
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
      const item = section.kind === 'memory' ? buildMemoryItem(file, !!memorySearch || isTwin(file)) : buildNoteItem(file, section);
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

/** What the rows of all sources share: { item, row, metaEl }. */
function buildNoteRow(path, title, below, modified) {
  const item = document.createElement('div');
  item.className = 'session-item memory-item';
  item.dataset.filepath = path;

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
  titleEl.setAttribute('aria-label', [title, below].filter(Boolean).join(', '));
  titleEl.tabIndex = -1;
  item.addEventListener('mousedown', (e) => { if (e.button === 0 && !e.target.closest('button, [data-row]')) { e.preventDefault(); focusMemoryRow(titleEl); } });

  const pathEl = document.createElement('div');
  pathEl.className = 'session-id';
  pathEl.textContent = below;

  const metaEl = document.createElement('div');
  metaEl.className = 'session-meta';
  const dead = memoryDeadLinks.get(path);
  metaEl.textContent = dead ? `${window.NoteList.plural(dead, 'link leads', 'links lead')} nowhere` : '';

  const timeEl = document.createElement('div');
  timeEl.className = 'note-time';
  timeEl.textContent = formatDate(new Date(modified));

  info.append(titleEl, ...(below ? [pathEl] : []), metaEl); // without words it takes no line (calm-pages.css)
  row.append(info, timeEl);
  item.appendChild(row);
  return { item, row, metaEl };
}

/** A search says of each hit which source it is from. */
function addSourceBadge(metaEl, source) {
  if (!memorySearch) return;
  const badge = document.createElement('span');
  badge.className = 'memory-source-badge';
  badge.textContent = source;
  metaEl.prepend(badge);
}

/** A file of a knowledge folder, or a handoff. */
function buildNoteItem(file, { kind, source }) {
  const { item, metaEl } = buildNoteRow(file.path, file.title, kind === 'kb' ? file.rel : file.project || file.rel, file.modified);
  item.title = file.path;
  if (file.error) metaEl.textContent = `Could not be read: ${file.error}`;
  addSourceBadge(metaEl, source);
  item.addEventListener('click', () => openNote({ kind, path: file.path, title: file.title }, { find: memorySearch?.find }));
  return item;
}

function buildMemoryItem(file, hasPlace) {
  const { item, row, metaEl } = buildNoteRow(file.filePath, file.name || file.filename, hasPlace ? file.displayPath : '', file.modified);
  item.title = file.filePath;
  addSourceBadge(metaEl, 'Agent file');

  // A sign only for what is not just a file to read: schedule-*.md. Behind the name, so that all names begin at one place.
  const isSchedule = file.filename.startsWith('schedule-');
  if (isSchedule) {
    const icon = document.createElement('span');
    icon.className = 'memory-schedule-icon';
    icon.innerHTML = ICONS.schedule(15);
    row.appendChild(icon);
  }

  // Play button for schedule files
  if (isSchedule) {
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

  item.addEventListener('click', () => openNote({ kind: 'memory', path: file.filePath, title: file.name || file.filename }, { find: memorySearch?.find }));
  return item;
}

// Through openNote() (note-view.js), which keeps the way back.
// Answers as openPlan(). False: there is no typed text of it to show either.
async function openMemory(file, stillWanted = takeViewTurn()) {
  const [{ content, notUtf8, missing, error }, noEditor] = await Promise.all([window.api.readMemory(file.filePath), needEditor()]);
  if (!stillWanted()) return undefined;
  if (missing && !memoryPanel.holdsUnsaved(file.filePath)) return false;
  if (noEditor) { await alertDialog(noEditor, { title: file.filename }); return undefined; }
  if (error) { await alertDialog(error, { title: `“${file.filename}” was not opened` }); return undefined; }
  currentMemoryFilePath = file.filePath;

  showMemoryViewer();
  if (holdsFile(memoryPanel, file.filePath, content)) memoryPanel.links.refresh();
  else memoryPanel.open(file.name ? `${file.name}/${file.filename}` : file.filename, file.filePath, content, { notUtf8 });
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
