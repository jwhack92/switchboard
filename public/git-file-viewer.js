// git-file-viewer.js: a changed file, opened from its diff in the Git tab, in
// the app's own viewer (viewer-panel.js) over the project's page.
//
//   openGitFile(project, repo, path, line)
//   attachGitFile(project, view)   puts it back when the page was built again
//
// The diff stays underneath as it was. The file is read through
// readProjectFile, which refuses a path that leads out of the repository.

let gitFile = null; // { host, panel, projectId, open, view, back }

function gitFileParts() {
  if (gitFile) return gitFile;
  const host = gitEl('div', 'git-file-viewer');
  host.setAttribute('role', 'region');
  host.setAttribute('aria-label', 'File');
  const panel = new ViewerPanel(host, {
    copyPath: true, copyContent: true, language: 'auto',
    onSave: (filePath, content, base) => window.api.saveFileForPanel(filePath, content, base),
  });
  const back = gitButton('gd-btn git-file-back', 'Back to changes ', 'Back to changes (Escape)');
  back.append(gitEl('kbd', '', 'Esc'));
  back.setAttribute('aria-label', 'Back to changes');
  back.onclick = closeGitFile;
  panel.toolbar.el.prepend(back);
  host.addEventListener('keydown', (e) => {
    // The editor and its search take their own Escape first.
    if (e.key !== 'Escape' || e.defaultPrevented) return;
    e.preventDefault();
    closeGitFile();
  });
  return gitFile = { host, panel, projectId: null, open: false, view: null, back: null, request: 0 };
}

async function openGitFile(project, repo, path, line) {
  const viewer = gitFileParts();
  const request = viewer.request += 1;
  const from = document.activeElement;
  let result;
  try { result = await readWithEditor(window.api.readProjectFile(repo.root || repo.path, path)); } catch (err) { result = { ok: false, error: err.message }; }
  const view = document.getElementById('git-workspace-view');
  if (request !== viewer.request || !view || view.offsetParent === null || selectedProject()?.id !== project.id || projectGitView(project) !== 'changes') return;
  const cannotShow = result?.code === 'PREVIEW_UNAVAILABLE';
  if (!result?.ok && !cannotShow) {
    await alertDialog(result?.error || 'Could not open the file.', { title: path });
    return;
  }
  Object.assign(viewer, { projectId: project.id, open: true, back: from });
  attachGitFile(project, view);
  const filePath = result.filePath || `${repo.root || repo.path}/${path}`;
  viewer.panel.open(`${gitRepoName(repo)} · ${pathBasename(path)}`, filePath, result.content ?? '', cannotShow
    ? { unavailable: result.error }
    : { ...result, target: { line } });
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
  if (panel.isDirty()) {
    const question = 'This file has unsaved text. Close it? The text comes back when you open the file here again, but only until this window is closed.';
    if (!await confirmDialog(question, { title: 'Unsaved text', confirm: 'Close the file' })) return;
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
