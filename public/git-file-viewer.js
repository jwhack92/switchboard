// git-file-viewer.js: a changed file, opened from its diff in the Git tab, in
// the app's own viewer (viewer-panel.js) over the project's page.
//
//   openGitFile(project, repo, path, line, compare)   compare: for an editor beside the
//                                  text before (git-edit.js)
//   gitFileWritten(project)        a file was written here: its diff is read again
//   attachGitFile(project, view)   puts it back when the page was built again
//
// The diff stays underneath as it was. The file is read through
// readProjectFile, which refuses a path that leads out of the repository.

let gitFile = null; // { host, panel, project, projectId, open, view, back }

function gitFileParts() {
  if (gitFile) return gitFile;
  const host = gitEl('div', 'git-file-viewer');
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'File');
  const panel = new ViewerPanel(host, {
    fileMenu: (...args) => window.FileMenu.showTextMenu(...args),
    language: 'auto',
    onSave: async (filePath, content, base) => {
      const result = await window.api.saveFileForPanel(filePath, content, base);
      if (result.ok) gitFileWritten(gitFile.project);
      return result;
    },
  });
  const back = gitButton('gd-btn git-file-back', '', 'Back to changes (Esc)');
  back.append(gitEl('span'), gitEl('kbd', '', 'Esc'));
  back.setAttribute('aria-label', 'Back to changes');
  back.onclick = closeGitFile;
  panel.toolbar.el.prepend(back);
  host.addEventListener('keydown', (e) => {
    // The editor and its search take their own Escape first.
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    closeGitFile();
  });
  return gitFile = { host, panel, project: null, projectId: null, open: false, view: null, back: null, request: 0 };
}

/** The diff of a file that was written here is an old one now. */
function gitFileWritten(project) {
  readGitChangesAgain(project, () => {});
}

/**
 * compare(content): promise of { target, against }: the place, and what the editor
 * shows beside the file (viewer-panel.js), or null for against when that is not known.
 */
async function openGitFile(project, repo, path, line, compare = null) {
  const viewer = gitFileParts();
  const request = viewer.request += 1;
  const from = document.activeElement;
  let result;
  // As its source when it is to be edited: an HTML page would come as a page.
  const read = compare ? { asText: true } : undefined;
  let place = { target: { line } };
  try {
    result = await readWithEditor(window.api.readProjectFile(repo.root || repo.path, path, read));
    if (compare && result?.ok && typeof result.content === 'string' && !result.notUtf8 && !result.tail) place = await compare(result.content);
  } catch (err) { result = { ok: false, error: err.message }; }
  const view = document.getElementById('git-workspace-view');
  if (request !== viewer.request || !view || view.offsetParent === null || selectedProject()?.id !== project.id || projectGitView(project) !== 'changes') return;
  const cannotShow = result?.code === 'PREVIEW_UNAVAILABLE';
  if (!result?.ok && !cannotShow) {
    await alertDialog(result?.error || 'There was no answer. Try it again.', { title: path });
    return;
  }
  Object.assign(viewer, { project, projectId: project.id, open: true, back: from });
  viewer.host.classList.toggle('git-edit', !!place.against);
  viewer.host.querySelector('.git-file-back span').textContent = place.against ? 'Done ' : 'Back to changes ';
  viewer.host.querySelector('.git-file-back').setAttribute('aria-label', place.against ? 'Done, back to changes' : 'Back to changes');
  attachGitFile(project, view);
  const filePath = result.filePath || `${repo.root || repo.path}/${path}`;
  viewer.panel.open(`${gitRepoName(repo)} · ${pathBasename(path)}`, filePath, result.content ?? '', cannotShow
    ? { unavailable: result.error }
    : { ...result, ...read, ...place, ...(compare ? { preview: false } : {}) });
  if (compare && !place.against && !viewer.panel.notice.kind) viewer.panel.notice.say('Only the file is shown: its text before the changes could not be put beside it.');
  if (!viewer.host.contains(document.activeElement)) viewer.host.querySelector('.git-file-back').focus();
}

function attachGitFile(project, view) {
  if (!gitFile?.open || gitFile.projectId !== project.id || !view?.parentElement) return;
  if (gitFile.view === view && gitFile.host.parentElement === view.parentElement) return;
  gitFile.view = view;
  view.parentElement.append(gitFile.host);
  // The keyboard would reach what the file covers.
  for (const other of view.parentElement.children) if (other !== gitFile.host) other.inert = true;
}

async function closeGitFile() {
  const { host, panel, back } = gitFile;
  await panel.saveDone(); // Ctrl+S and then Escape: that text is not unsaved
  if (!gitFile.open) return;
  if (panel.isDirty()) {
    const question = 'Without a save the text is there when you open the file here again, until this window is closed.';
    const answer = await confirmDialog(question, { title: `Save “${String(panel.filePath).split(/[\\/]/).pop()}”?`, confirm: 'Save', other: 'Go back without saving' });
    if (!answer) return;
    if (answer !== 'other') {
      await panel._save();
      if (panel.isDirty()) return; // the bar above the text says why
    }
    if (!gitFile.open) return;
  }
  gitFile.open = false;
  for (const other of host.parentElement?.children || []) other.inert = false;
  host.remove();
  panel.destroy();
  gitFile.view = null;
  // The list may have been drawn again meanwhile, and the row it was opened from is another one.
  const next = back?.isConnected ? back : document.querySelector('#git-workspace-view .git-file-row.selected');
  next?.focus({ preventScroll: true });
}
