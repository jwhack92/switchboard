// The Scratch session: a session for something that belongs to no project, in
// one folder of its own that main makes when it is first needed
// (scratch-folder.js). In the lists it is a folder like any other, called
// "Scratch".
// Depends on: projectRootLabel (projects-view.js), shortProjectPath (utils.js),
// resolveDefaultSessionOptions, launchTerminalSession, alertDialog (dialogs.js),
// launchNewSession (app.js), launchInView (switcher-actions.js)

const SCRATCH_LABEL = 'Scratch';
let scratchFolderKey = null;

function scratchKey(projectPath) {
  const key = projectPath.replace(/[\\/]+$/, '');
  return window.api.platform === 'win32' ? key.replace(/\//g, '\\').toLowerCase() : key;
}

// Asked while the page loads, so it is answered before the project list is.
window.api.getScratchPath().then((folder) => { if (folder) scratchFolderKey = scratchKey(folder); });

function isScratchFolder(projectPath) {
  return !!projectPath && scratchFolderKey !== null && scratchKey(projectPath) === scratchFolderKey;
}

/** What a folder is called in the Sessions list: a folder of a project by that project, any other by its last two parts. */
function folderDisplayName(projectPath) {
  return (!isScratchFolder(projectPath) && projectRootLabel(projectPath)) || shortProjectPath(projectPath);
}

/** The folder as a project to start something in, or null after a box that says why not. */
async function openScratchFolder() {
  const made = await window.api.ensureScratchFolder();
  if (!made || !made.ok) {
    await alertDialog('No session was started, because the Scratch folder could not be made. ' + ((made && made.error) || 'Try it again.'), { title: SCRATCH_LABEL });
    return null;
  }
  return { projectPath: made.path };
}

/** Starts a session there and shows it. Answers its id, or null when nothing was started. */
async function startScratchSession() {
  const project = await openScratchFolder();
  if (!project) return null;
  const options = await resolveDefaultSessionOptions(project);
  // A default meant for repositories; this folder is none, and git would refuse.
  delete options.worktree;
  delete options.worktreeName;
  let id = null;
  await launchInView(async () => { id = await launchNewSession(project, options, { focus: true }); });
  return id;
}

/** A terminal that belongs to no project opens there too. */
async function startScratchTerminal() {
  const project = await openScratchFolder();
  if (project) await launchTerminalSession(project);
}
