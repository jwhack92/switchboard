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

// Show it in the file manager. What changes files is in file-by-hand.js.
async function manageProjectEntry(projectPath, relativePath, action, { shell, platform }) {
  const { filePath, stat } = resolveManagedEntry(projectPath, relativePath);
  const result = { action, projectPath, relativePath, filePath };
  if (action === 'reveal') {
    shell.showItemInFolder(filePath);
  } else if (action === 'open-folder') {
    if (!stat.isDirectory()) throw new Error('This is not a folder');
    const error = await openFolder(filePath, { shell, platform });
    if (error) throw new Error(error);
  } else {
    throw new Error('Unknown file action');
  }
  return result;
}

module.exports = { manageProjectEntry, resolveManagedEntry, isOtherSpelling };
