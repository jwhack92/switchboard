// session-files.js: which files a session read and changed, and whether another
// running session changed the same ones.
//
//   openSessionFiles(sessionId)      the panel over the window: the button in the
//                                    terminal header, and the menu of a session
//   showSessionFilesNote(sessionId)  the header is about this session now; also for
//                                    the note about its last turn (turn-files.js)
//
// Main reads it out of the transcripts (session-files.js in the root) and says
// when there is more. The paths and names come from there: they are only ever
// set as text.
//
// Depends on globals: openPanelOver, historyPanel (git-graph-panel.js),
// sessionMap, openSessions, activeSessionId (app.js), SessionChains (session-chains.js),
// formatDate (utils.js), formatEntryTime, showJsonlViewer (jsonl-viewer.js),
// historyAgents, historyAgentName (history-agents.js), historySeek
// (history-seek.js), ViewerPanel (viewer-panel.js), showContextMenu (projects-view.js), ToAnother (to-another.js).

const SESSION_FILES_ROWS = 200;
const SESSION_FILE_KINDS = [['create', 'Created'], ['write', 'Written'], ['edit', 'Edited'], ['read', 'Read']];

/** "Created, edited 3 times" */
function sessionFileDoings(counts, changedOnly) {
  const parts = SESSION_FILE_KINDS.filter(([kind]) => counts[kind] && !(changedOnly && kind === 'read'))
    .map(([kind, word]) => (counts[kind] === 1 ? word : `${word} ${counts[kind]} times`));
  return parts.map((part, i) => (i ? part.toLowerCase() : part)).join(', ');
}

/** The file's name and the folder it is in, that one from the session's folder on when it is inside. */
function sessionFilePlace(path, projectPath) {
  const parts = path.split(/[\\/]/);
  const name = parts.pop();
  const folder = path.slice(0, path.length - name.length).replace(/(.)[\\/]$/, '$1');
  const windows = /^[a-z]:|^\\\\/i.test(path);
  const spell = (text) => (windows ? text.replace(/\\/g, '/').toLowerCase() : text);
  const root = (projectPath || '').replace(/[\\/]+$/, '');
  if (root && spell(folder) === spell(root)) return { name, folder: '' };
  if (root && spell(folder).startsWith(spell(root) + '/')) return { name, folder: folder.slice(root.length + 1) };
  return { name, folder };
}

/** The files to show, newest first. With changedOnly, only its changes count for the time and the agent. */
function sessionFilesShown(files, changedOnly) {
  if (!changedOnly) return files;
  return files.filter((file) => file.changed)
    .map((file) => ({ ...file, ms: file.changedMs, agent: file.changedByAgent, events: file.events.filter((e) => e.kind !== 'read') }))
    .sort((a, b) => b.ms - a.ms);
}

function sessionFilesName(sessionId) {
  const session = sessionMap.get(sessionId) || openSessions.get(sessionId)?.session;
  return (session && SessionChains.nameOf(session)) || `Session ${sessionId.slice(0, 8)}`;
}

/** What the header says about [{ path, others }], or null. */
function sessionFilesNoteText(shared, nameOf) {
  if (!shared || !shared.length) return null;
  const fileName = (path) => path.split(/[\\/]/).pop();
  const names = [...new Set(shared.flatMap((file) => file.others.map((other) => nameOf(other.sessionId))))];
  const who = names.length === 1 ? `\u201c${names[0]}\u201d` : `${names.length} other sessions`;
  const what = shared.length === 1 ? fileName(shared[0].path) : `${shared.length} files`;
  return {
    text: `${what} also changed by ${who}`,
    title: `Changed by this session, and in the last hour by ${names.map((name) => `\u201c${name}\u201d`).join(', ')}:\n`
      + shared.slice(0, 10).map((file) => file.path).join('\n') + (shared.length > 10 ? `\nand ${shared.length - 10} more` : ''),
  };
}

const sessionFilesEl = (...args) => makeEl(...args); // utils.js

// --- The panel ---

let sessionFilesOpen = null; // { sessionId, load } while the panel is on screen
let sessionFileViewer = null; // { host, panel }: made once, since a ViewerPanel lives as long as the window

function sessionFilesViewer() {
  if (sessionFileViewer) return sessionFileViewer;
  const host = sessionFilesEl('div', 'sf-viewer');
  const viewer = sessionFileViewer = { host, back: () => {} };
  viewer.panel = new ViewerPanel(host, {
    fileMenu: (...args) => window.FileMenu.showTextMenu(...args),
    language: 'auto',
    onSave: (filePath, content, base) => window.api.saveFileForPanel(filePath, content, base),
    onClose: () => viewer.back(),
  });
  return viewer;
}

function createSessionFilesView(sessionId) {
  const projectPath = (sessionMap.get(sessionId) || openSessions.get(sessionId)?.session)?.projectPath;
  const el = sessionFilesEl('div', 'sf-view');
  const bar = sessionFilesEl('div', 'sf-bar');
  const label = sessionFilesEl('label', 'sf-check');
  const only = sessionFilesEl('input', '');
  only.type = 'checkbox';
  only.checked = true;
  label.append(only, 'Changed only');
  const count = sessionFilesEl('span', 'sf-count', 'Reading the conversation\u2026');
  count.setAttribute('role', 'status');
  const review = sessionFilesEl('button', 'gg-btn sf-review', 'Review changes');
  review.title = 'Show what this session changed in the Changes view of its project';
  review.hidden = true;
  review.addEventListener('click', () => reviewSessionFiles(sessionId, files.filter((file) => file.changed).map((file) => file.path)));
  const reviewer = sessionFilesEl('button', 'gg-btn', 'Have it reviewed by\u2026');
  reviewer.title = 'Put these files at the prompt of another session, or of a new one. You send it';
  reviewer.setAttribute('aria-haspopup', 'menu');
  reviewer.hidden = true;
  reviewer.addEventListener('click', () => showContextMenu(window.ToAnother.reviewItems(sessionId, files.filter((file) => file.changed).map((file) => file.path)), { anchor: reviewer }));
  bar.append(label, count, review, reviewer);
  const hint = sessionFilesEl('div', 'sf-hint', 'Files changed by a shell command (Bash) are not listed.');
  const listEl = sessionFilesEl('ul', 'sf-list');
  el.append(bar, hint, listEl);

  let files = [];
  let agents = [];
  let rows = SESSION_FILES_ROWS;
  let gone = false, loading = false, again = false;
  let pointerInList = false, waits = false;
  let opening = 0;
  const unfolded = new Set(); // paths

  async function load() {
    if (loading) { again = true; return; }
    loading = true;
    const [got, named] = await Promise.all([
      window.api.sessionFilesList(sessionId).catch((err) => ({ error: err.message })),
      window.api.listSessionAgents(sessionId).catch(() => []),
    ]);
    loading = false;
    if (gone) return;
    if (got.error) {
      tellIn(count, `The files cannot be listed. ${got.error}`);
    } else {
      files = got.files;
      review.hidden = reviewer.hidden = !files.some((file) => file.changed);
      agents = named;
      // A row that comes in above would put another file under the pointer, and behind an open file
      // the list would lose its place.
      if ((pointerInList && listEl.children.length) || el.classList.contains('sf-reading')) waits = true; else render();
    }
    if (again) { again = false; load(); }
  }

  function agentOf(event) {
    if (!event.agent) return '';
    const agent = agents.find((one) => one.key === event.agentKey);
    return agent ? historyAgentName(agent) : 'an agent';
  }

  function makeRow(file) {
    const row = sessionFilesEl('li', 'sf-row');
    const { name, folder } = sessionFilePlace(file.path, projectPath);
    const head = sessionFilesEl('div', 'sf-head');
    const open = sessionFilesEl('button', 'sf-open');
    open.title = `Open ${file.path}`;
    open.dataset.key = `open ${file.path}`;
    open.append(sessionFilesEl('span', 'sf-name', name), sessionFilesEl('span', 'sf-folder', folder));
    const failed = sessionFilesEl('div', 'sf-failed');
    failed.setAttribute('role', 'alert');
    open.addEventListener('click', () => openFile(file.path, name, failed));
    const doings = sessionFilesEl('span', 'sf-doings', sessionFileDoings(file.counts, only.checked) + (file.agent ? ', by an agent' : ''));
    if (file.agent) doings.title = [...new Set(file.events.filter((e) => e.agent).map(agentOf))].join('\n');
    const time = sessionFilesEl('span', 'sf-time', file.ms ? formatDate(new Date(file.ms)) : '');
    time.title = file.ms ? new Date(file.ms).toLocaleString() : '';
    const more = sessionFilesEl('button', 'sf-more', 'Messages');
    more.title = 'Show where in the message history';
    more.setAttribute('aria-label', `Places in the message history: ${name}`);
    more.dataset.key = `more ${file.path}`;
    head.append(open, doings, time, more);
    row.append(head);
    if (file.others.length) {
      const said = file.others.map((other) => `\u201c${sessionFilesName(other.sessionId)}\u201d (${formatDate(new Date(other.ms))})`).join(', ');
      row.classList.add('sf-shared');
      row.append(sessionFilesEl('div', 'sf-others', file.changed
        ? `Changed by this session and by ${said}`
        : `Read by this session, changed by ${said}`));
    }
    row.append(failed);
    const events = sessionFilesEl('div', 'sf-events');
    const fold = () => {
      const shown = unfolded.has(file.path);
      events.hidden = !shown;
      more.setAttribute('aria-expanded', String(shown));
      if (shown && !events.children.length) events.append(...file.events.map(makeEvent));
    };
    more.addEventListener('click', () => {
      if (!unfolded.delete(file.path)) unfolded.add(file.path);
      fold();
    });
    fold();
    row.append(events);
    return row;
  }

  function makeEvent(event) {
    const word = SESSION_FILE_KINDS.find(([kind]) => kind === event.kind)[1];
    const by = agentOf(event);
    const button = sessionFilesEl('button', 'sf-event', [word, event.ms ? formatEntryTime(event.ms) : '', by && `by ${by}`].filter(Boolean).join(' \u00b7 '));
    button.title = 'Go to this place in the message history';
    button.dataset.key = `event ${event.id}`;
    button.addEventListener('click', () => showSessionFileEvent(sessionId, event));
    return button;
  }

  function render() {
    waits = false;
    const list = sessionFilesShown(files, only.checked);
    const shared = list.filter((file) => file.others.length).length;
    const key = listEl.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const top = listEl.scrollTop;
    listEl.replaceChildren(...list.slice(0, rows).map(makeRow));
    if (list.length > rows) {
      const item = sessionFilesEl('li', 'sf-rest');
      const button = sessionFilesEl('button', 'gg-btn', `Show more (${list.length - rows})`);
      button.dataset.key = 'rest';
      button.addEventListener('click', () => {
        const at = rows;
        rows += SESSION_FILES_ROWS;
        render();
        listEl.children[at]?.querySelector('.sf-open').focus();
      });
      item.append(button);
      listEl.append(item);
    }
    listEl.scrollTop = top;
    if (key) ([...listEl.querySelectorAll('[data-key]')].find((one) => one.dataset.key === key) || only).focus({ preventScroll: true });
    const files_ = `${list.length} ${list.length === 1 ? 'file' : 'files'}`;
    count.textContent = !files.length ? 'No file was read or changed yet.'
      : !list.length ? 'No file was changed yet.'
        : shared ? `${files_}, ${shared} also changed by another session` : files_;
  }

  async function openFile(path, name, failed) {
    const mine = ++opening;
    const got = await readWithEditor(window.api.readFileForPanel(path), failed).catch((err) => ({ error: err.message }));
    if (gone || mine !== opening) return;
    if (!got.ok && got.code !== 'PREVIEW_UNAVAILABLE') {
      tellIn(failed, got.code === 'ENOENT' ? 'This file is not there any more.' : `It cannot be opened. ${got.error}`);
      return;
    }
    const viewer = sessionFilesViewer();
    const from = document.activeElement;
    viewer.back = () => {
      closeFile();
      if (from && from.isConnected) from.focus({ preventScroll: true }); else only.focus();
      if (waits) render();
    };
    el.classList.add('sf-reading');
    el.append(viewer.host);
    viewer.panel.open(name, got.filePath || path, got.content || '', { ...got, unavailable: got.ok ? undefined : got.error });
    (viewer.host.querySelector('.cm-content') || viewer.host.querySelector('button')).focus({ preventScroll: true });
  }

  function closeFile() {
    if (!el.classList.contains('sf-reading')) return;
    el.classList.remove('sf-reading');
    sessionFileViewer.panel.destroy(); // typed text that is not saved waits in it
    sessionFileViewer.host.remove();
  }

  only.addEventListener('change', () => { rows = SESSION_FILES_ROWS; render(); });
  listEl.addEventListener('mouseenter', () => { pointerInList = true; });
  listEl.addEventListener('mouseleave', () => { pointerInList = false; if (waits && !el.classList.contains('sf-reading')) render(); });
  // Escape goes from the file to the list first.
  el.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || e.defaultPrevented || !el.classList.contains('sf-reading')) return;
    e.preventDefault();
    sessionFileViewer.back();
  });

  function tell() {
    window.api.sessionFilesWatch(sessionId, !document.hidden).catch(() => {});
    if (!document.hidden) load();
  }

  return {
    mount(body) {
      body.append(el);
      sessionFilesOpen = { sessionId, load };
      document.addEventListener('visibilitychange', tell);
      tell();
    },
    rekey(_oldId, newId) {
      sessionId = newId;
      sessionFilesOpen = { sessionId, load };
      tell();
    },
    focus() { if (!el.contains(document.activeElement)) (el.classList.contains('sf-reading') ? sessionFileViewer.host.querySelector('button') : only).focus({ preventScroll: true }); },
    destroy() {
      gone = true;
      closeFile();
      sessionFilesOpen = null;
      document.removeEventListener('visibilitychange', tell);
      window.api.sessionFilesWatch(null, false).catch(() => {});
    },
  };
}

function openSessionFiles(sessionId) {
  openPanelOver({ sessionId, title: 'Changed files', view: () => createSessionFilesView(sessionId) });
}

async function showSessionFileEvent(sessionId, event) {
  if (historyPanel) historyPanel.close({ focus: false });
  await showJsonlViewer(sessionMap.get(sessionId) || { sessionId });
  if (event.agentKey) await historyAgents.openKey(event.agentKey);
  historySeek.start(event.id);
}

// --- The header ---

let sessionFilesOverlaps = {}; // of every running session, from main
let sessionFilesBtn = null, sessionFilesNote = null;

function showSessionFilesNote(sessionId) {
  if (!sessionFilesBtn) return;
  if (typeof showTurnFilesNote === 'function') showTurnFilesNote(sessionId);
  const session = sessionId && (sessionMap.get(sessionId) || openSessions.get(sessionId)?.session);
  // A terminal has no transcript, and a task's log belongs to no session.
  sessionFilesBtn.hidden = !sessionId || session?.type === 'terminal';
  const note = sessionId ? sessionFilesNoteText(sessionFilesOverlaps[sessionId], sessionFilesName) : null;
  sessionFilesNote.hidden = !note;
  if (!note) return;
  sessionFilesNote.querySelector('.sf-note-text').textContent = note.text;
  sessionFilesNote.title = note.title;
  sessionFilesNote.setAttribute('aria-label', `${note.text}. Show the files.`);
}

function addSessionFilesHeader() {
  const controls = document.getElementById('terminal-header-controls');
  if (!controls) return;
  const open = () => { if (activeSessionId) openSessionFiles(activeSessionId); };
  sessionFilesNote = sessionFilesEl('button', 'sf-note');
  sessionFilesNote.id = 'session-files-note';
  sessionFilesNote.hidden = true;
  sessionFilesNote.append(sessionFilesEl('span', 'sf-note-text'));
  sessionFilesNote.addEventListener('click', open);
  controls.prepend(sessionFilesNote);
  sessionFilesBtn = sessionFilesEl('button', 'fp-toolbar-btn header-icon-btn');
  sessionFilesBtn.id = 'session-files-btn';
  sessionFilesBtn.title = 'Files this session read or changed';
  sessionFilesBtn.setAttribute('aria-label', 'Changed files');
  sessionFilesBtn.append(sessionFilesEl('span', 'header-btn-label', 'Changed files'));
  sessionFilesBtn.hidden = true;
  sessionFilesBtn.addEventListener('click', open);
  controls.append(sessionFilesBtn);

  const take = (overlaps) => {
    sessionFilesOverlaps = overlaps || {};
    showSessionFilesNote(activeSessionId);
    window.SharedFiles?.changed(); // the rows of all of them
    if (sessionFilesOpen && !document.hidden) sessionFilesOpen.load();
  };
  // Not before app.js, whose variables this needs.
  document.addEventListener('DOMContentLoaded', () => {
    window.api.onSessionFilesOverlaps(take);
    window.api.onSessionFilesTouched((id) => { if (sessionFilesOpen && sessionFilesOpen.sessionId === id) sessionFilesOpen.load(); });
    window.api.sessionFilesOverlaps().then(take, () => {}); // an older main has no answer
  });
}

if (typeof document !== 'undefined') addSessionFilesHeader();
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { sessionFileDoings, sessionFilePlace, sessionFilesShown, sessionFilesNoteText };
}
