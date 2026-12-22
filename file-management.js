const fs = require('fs');
const path = require('path');
const { resolveProjectEntry } = require('./project-files');
const { openFolder } = require('./open-outside');

// Resolve the parent, not the leaf: renaming/trashing a symlink must act on
// the link itself. Parents still have to resolve inside the project.
function resolveManagedEntry(projectPath, relativePath) {
  if (typeof relativePath !== 'string' || !relativePath || path.isAbsolute(relativePath)) {
    throw new Error('Invalid project-relative path');
  }
  const { root } = resolveProjectEntry(projectPath);
  const candidate = path.resolve(root, relativePath);
  if (candidate === root) throw new Error('The project folder itself cannot be changed');
  const { resolved: parent } = resolveProjectEntry(root, path.relative(root, path.dirname(candidate)));
  const filePath = path.join(parent, path.basename(candidate));
  const stat = fs.lstatSync(filePath);
  return { root, filePath, stat };
}

// readme.md → README.md: on Windows and macOS the new name finds the item
// itself. Its folder lists the new spelling only when it is another item.
function isOtherSpelling(filePath, newFilePath) {
  return filePath.toLowerCase() === newFilePath.toLowerCase()
    && !fs.readdirSync(path.dirname(filePath)).includes(path.basename(newFilePath));
}

// withoutWatches(filePath, act) runs act() while nothing at or below filePath
// is watched (file-watch.js `without`): Windows refuses it otherwise.
async function manageProjectEntry(projectPath, relativePath, action, newName, { shell, platform, confirmTrash, withoutWatches = (_filePath, act) => act() }) {
  const { filePath, stat } = resolveManagedEntry(projectPath, relativePath);
  const result = { action, projectPath, relativePath, filePath };
  if (action === 'reveal') {
    shell.showItemInFolder(filePath);
  } else if (action === 'open-folder') {
    if (!stat.isDirectory()) throw new Error('Not a folder');
    const error = await openFolder(filePath, { shell, platform });
    if (error) throw new Error(error);
  } else if (action === 'rename') {
    if (typeof newName !== 'string' || !newName.trim() || newName === '.' || newName === '..' || /[/\\\0]/.test(newName)) {
      throw new Error('Enter a file or folder name without path separators');
    }
    const newFilePath = path.join(path.dirname(filePath), newName);
    if (newFilePath === filePath) return { ...result, cancelled: true };
    // lstat also catches dangling symlinks, which existsSync would miss.
    try {
      fs.lstatSync(newFilePath);
      if (!isOtherSpelling(filePath, newFilePath)) throw new Error('A file or folder with that name already exists');
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
    await withoutWatches(filePath, () => fs.renameSync(filePath, newFilePath));
    result.newFilePath = newFilePath;
    result.newRelativePath = path.join(path.dirname(relativePath), newName);
  } else if (action === 'trash') {
    if (!await confirmTrash(filePath, stat.isDirectory())) return { ...result, cancelled: true };
    // A native confirmation is asynchronous. Recheck before acting in case
    // the item or one of its parents was replaced while the dialog was open.
    const current = resolveManagedEntry(projectPath, relativePath);
    if (current.filePath !== filePath || current.stat.ino !== stat.ino || current.stat.dev !== stat.dev) {
      throw new Error('The item changed while confirming. Refresh the files and try again.');
    }
    await withoutWatches(filePath, () => shell.trashItem(filePath));
  } else {
    throw new Error('Unknown file action');
  }
  return result;
}

module.exports = { manageProjectEntry, resolveManagedEntry };
