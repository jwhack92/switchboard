// knowledge-settings.js: the list of knowledge folders in the global settings.
//
// Not part of Save Settings: main opens the folder picker and writes the list
// itself (knowledge-ipc.js), so a change is there at once and Cancel does not
// take it back. The field says so.
//
// Depends on, when called: NoteList (note-list.js), showStatusNote (status-note.js), sayFailure (failure-note.js)

let knowledgeField = null; // the field on screen, or one that has left it

function knowledgeFolderWords({ state, error, count, leftOut }) {
  if (state === 'loading') return 'Being read';
  if (state === 'missing') return 'Folder not found. It is skipped.';
  if (state !== 'ok') return `Could not be read: ${error}`;
  return [window.NoteList.plural(count, 'file', 'files'), window.NoteList.leftOutText(leftOut)].filter(Boolean).join('. ');
}

/** Draws the list into the field. `said`: an answer to a button, in words. */
function drawKnowledgeFolders(field, folders, said = '') {
  const el = (tag, className, text) => {
    const made = document.createElement(tag);
    made.className = className;
    if (text) made.textContent = text;
    return made;
  };
  const list = el('ul', 'knowledge-folders');
  for (const folder of folders) {
    const row = el('li', 'knowledge-folder');
    const text = el('div', 'knowledge-folder-text');
    const isWrong = folder.state === 'missing' || folder.state === 'failed';
    text.append(el('div', 'knowledge-folder-path', folder.path), el('div', 'knowledge-folder-state' + (isWrong ? ' is-wrong' : ''), knowledgeFolderWords(folder)));
    const remove = el('button', 'settings-check-updates-btn', 'Remove');
    remove.type = 'button';
    remove.title = 'Take this folder out of the Agent files tab. Its files stay as they are.';
    remove.setAttribute('aria-label', `Remove ${folder.path}`);
    remove.addEventListener('click', () => removeKnowledgeFolder(field, folder.path));
    row.append(text, remove);
    list.append(row);
  }
  const add = el('button', 'settings-check-updates-btn knowledge-add', 'Add folder…');
  add.type = 'button';
  add.addEventListener('click', () => changeKnowledgeFolders(field, () => window.api.addKnowledgeFolder()));
  const note = el('div', 'knowledge-said', said);
  note.setAttribute('role', 'status');
  field.replaceChildren(list, add, note);
}

/** Its files stay, so nothing is asked. The picker would have to find it again, so there is Undo. */
async function removeKnowledgeFolder(field, dir) {
  if (!await changeKnowledgeFolders(field, () => window.api.removeKnowledgeFolder(dir))) return;
  showStatusNote({ text: `Removed the folder ${dir}. Its files stay`, ms: 10000, action: { label: 'Undo', run: async () => {
    const answer = await window.api.putBackKnowledgeFolder(dir).catch((err) => ({ ok: false, error: err.message }));
    if (!answer.ok) sayFailure('The folder was not put back', answer.error, 'Add it again with “Add folder…”.');
    if (knowledgeField?.isConnected) refreshKnowledgeFolders(knowledgeField);
  } } });
}

/** Answers whether it was changed. */
async function changeKnowledgeFolders(field, change) {
  let answer;
  try { answer = await change(); } catch (err) { answer = { ok: false, error: err.message }; }
  const folders = answer.folders || (await window.api.getKnowledgeFolders().catch(() => ({ folders: [] }))).folders;
  drawKnowledgeFolders(field, folders, answer.ok ? '' : answer.error);
  field.querySelector('.knowledge-add').focus(); // the button that was pressed is gone
  return answer.ok;
}

async function refreshKnowledgeFolders(field) {
  let folders;
  try { ({ folders } = await window.api.getKnowledgeFolders()); } catch (err) {
    drawKnowledgeFolders(field, [], `The folders could not be read: ${err.message}`);
    return;
  }
  // A repaint takes the keyboard off its button, so it is put back on the same one.
  const at = [...field.querySelectorAll('button')].indexOf(document.activeElement);
  drawKnowledgeFolders(field, folders);
  if (at >= 0) (field.querySelectorAll('button')[at] || field.querySelector('.knowledge-add')).focus();
}

/** Fills the field of the settings page, and keeps it up to date while it is there. */
function showKnowledgeFolders(field) {
  if (!field) return;
  if (!knowledgeField) window.api.onNotesChanged(() => { if (knowledgeField.isConnected) refreshKnowledgeFolders(knowledgeField); });
  knowledgeField = field;
  return refreshKnowledgeFolders(field);
}
