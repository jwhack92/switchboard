// git-edit.js: what can be done to a file from its diff in the Changes view of the
// Git tab (git-changes-view.js): correct it, and take one change back.
//
//   editGitFile({ project, repo, file, line, column, split })   the diff becomes an
//                                 editor: the text before beside or above the file, at that line
//   takeBackGitChange({ project, repo, file, change })   writes the file without that
//                                 change. The status bar has Undo
//
// The editor is that of git-file-viewer.js, so what protects a file there does it
// here too: a save says which text it started from, and main refuses it when the
// file holds another one. To take a change back is such a save. Only the file on
// disk is written. What is staged stays as it is.
//
// The text before is not asked of git: the file and the diff give it
// (git-diff-apply.js), and only when both are of the same moment.
//
// Depends on globals: gitOldText, gitTextPossible, gitBlockOf, gitTakeBlock, gitPutBlock, parseGitDiff,
// openGitFile, gitFileWritten, TextBase, showStatusNote, alertDialog, confirmDialog, copyText

const GIT_TAKEN_KEPT = 20; // what Undo can put back, in this window
const gitTaken = [];       // { project, at, name, filePath, back }

/** The line of the new diff that was `line` in the old one: the same text, as near as there is one. */
function gitSameLine(model, line) {
  let best = null;
  for (const hunk of model.hunks) {
    for (const each of hunk.lines) {
      if (each.kind !== line.kind || each.text !== line.text) continue;
      if (!best || Math.abs(each.at - line.at) < Math.abs(best.at - line.at)) best = each;
    }
  }
  return best;
}

/** What git says of the file now, or null when that cannot be put onto a text. */
async function gitFreshDiff(project, repo, file) {
  const answer = await window.api.getProjectGitDiff(project.id, repo.path, file.path).catch(() => null);
  const model = answer?.ok ? parseGitDiff(answer.diff || '') : null;
  return gitTextPossible(file.change, model) ? model : null;
}

/** line: one of the diff's. A line that went leads to the one that came for it. */
function editGitFile({ project, repo, file, line, column = 1, split = false }) {
  const { model } = file;
  const placeOf = (at) => ({ line: at.kind === 'del' && at.mate ? at.mate.at : at.at, column: at.kind === 'del' ? 1 : column });
  const compare = async (content) => {
    const now = window.TextBase.plainText(content);
    let text = gitOldText(model, now);
    let at = line;
    if (text === null) {
      // The file was written after its diff was read: once more, for the file as it is.
      const fresh = await gitFreshDiff(project, repo, file);
      text = fresh && gitOldText(fresh, now);
      at = (fresh && gitSameLine(fresh, line)) || line;
    }
    return { target: placeOf(at), against: text === null ? null : { text, split, wrap: gitWraps() } };
  };
  return openGitFile(project, repo, file.path, line.at, compare);
}

const gitBaseName = (path) => path.split('/').pop();

/** Every line end of the text is the same one. In a mixed file nobody could say which one a line had. */
const gitOneLineEnd = (text) => new Set(text.match(/\r\n?|\n/g)).size < 2;

async function gitNotTaken(text) { await alertDialog(text, { title: 'Not taken back' }); }

/** Answers whether the file was written. */
async function takeBackGitChange({ project, repo, file, change }) {
  const block = gitBlockOf(file.rows, change);
  const at = { projectId: project.id, folderPath: repo.path };
  const again = 'This file was changed after its diff was read, so nothing was taken back. The diff is read again: look at it, and then take the change back.';
  let read;
  try { read = await window.api.readProjectFile(repo.root || repo.path, file.path, { asText: true }); } catch (err) { read = { error: err.message }; }
  if (!read?.ok || typeof read.content !== 'string') { await gitNotTaken(read?.error || 'The file could not be read.'); return false; }
  if (read.notUtf8 || read.tail || !gitOneLineEnd(read.content)) {
    await gitNotTaken(read.tail ? 'This file is too long to be changed here.'
      : read.notUtf8 ? 'This file is not UTF-8 text. Saving it here would destroy letters in it.'
        : 'This file has line ends of more than one kind, and a diff does not say which ones the lines had.');
    return false;
  }
  const now = window.TextBase.plainText(read.content);
  const taken = gitTakeBlock(block, now);
  if (!taken) {
    gitFileWritten(project);
    // A filter (Git LFS, $Id$) makes another text of it for git: then no new diff fits either.
    const fresh = await gitFreshDiff(project, repo, file);
    await gitNotTaken(fresh && gitOldText(fresh, now) === null ? 'Git shows this file otherwise than it is on disk, because of a filter or because it is being written. Change it in the editor instead.' : again);
    return false;
  }
  // Undo is a save too, and that takes the line ends from the file.
  if (read.content.includes('\r') && !taken.text.includes('\n')) {
    await gitNotTaken('Without this change the file has no line end left, and Undo could not give it back its Windows line ends. Change it in the editor instead.');
    return false;
  }
  const result = await gitWrite(read.filePath, taken.text, now, at);
  gitFileWritten(project);
  if (!result.ok) { await gitNotTaken(result.disk === undefined ? result.error : again); return false; }
  gitTaken.push({ project, at, name: gitBaseName(file.path), filePath: read.filePath, back: taken.back });
  if (gitTaken.length > GIT_TAKEN_KEPT) gitTaken.shift();
  sayGitTaken();
  return true;
}

/** Never rejects. at: the folder on screen, { projectId, folderPath }: main writes only while Git still answers for it. */
async function gitWrite(filePath, content, base, at) {
  try {
    const result = await window.api.saveFileForPanel(filePath, content, base, at);
    return result.ok ? result : { ...result, ok: false, error: result.error || 'The file could not be written.' };
  } catch (err) { return { ok: false, error: err.message }; }
}

/** Until it is clicked away: git has no other copy of what was taken back. */
function sayGitTaken() {
  const last = gitTaken.at(-1);
  if (last) showStatusNote({ key: 'git-taken', text: `Took back a change in ${last.name}`, action: { label: 'Undo', run: undoGitTaken, one: 'git-taken' } });
}

async function undoGitTaken() {
  const last = gitTaken.pop();
  if (!last) return;
  // again: the text was not looked at or not written, so the next try can work.
  const failed = async (why, again = false) => {
    if (again) gitTaken.push(last);
    const lines = last.back.taken.join('');
    if (!lines) { await alertDialog(why, { title: 'Not undone' }); return; }
    if (await confirmDialog(why, { title: 'Not undone. Copy the lines, to put them in by hand?', confirm: 'Copy the lines' })) await copyText(lines);
  };
  let read;
  try { read = await window.api.readFileForPanel(last.filePath, { asText: true }); } catch (err) { read = { error: err.message }; }
  if (!read?.ok || typeof read.content !== 'string' || read.notUtf8 || read.tail) await failed(`${last.name} could not be read. ${read?.error || ''}`.trim(), !read?.ok && read?.code !== 'ENOENT');
  else {
    const now = window.TextBase.plainText(read.content);
    const text = gitPutBlock(last.back, now);
    const result = text === null ? { ok: false } : await gitWrite(last.filePath, text, now, last.at);
    gitFileWritten(last.project);
    const unwritten = !!result.error && result.disk === undefined;
    if (!result.ok) await failed(unwritten ? result.error : `${last.name} was changed at this place since then, so nothing was overwritten.`, unwritten);
  }
  sayGitTaken(); // the one before it can be undone too
}
