// Mirror Claude CLI's project-folder naming so Switchboard-created folders
// match the ones the CLI writes for the same project path.
// Reverse-engineered from claude CLI 2.1.126.
function encodeProjectPath(projectPath) {
  const sanitized = projectPath.replace(/[^a-zA-Z0-9]/g, '-');
  if (sanitized.length <= 200) return sanitized;
  let h = 0;
  for (let i = 0; i < projectPath.length; i++) {
    h = (h << 5) - h + projectPath.charCodeAt(i) | 0;
  }
  return sanitized.slice(0, 200) + '-' + Math.abs(h).toString(36);
}

/** Whether transcripts of this project go into this folder. Windows folder names ignore case. */
function belongsToFolder(projectPath, folder, platform = process.platform) {
  if (!projectPath) return false;
  const name = encodeProjectPath(projectPath);
  return name === folder || (platform === 'win32' && name.toLowerCase() === folder.toLowerCase());
}

module.exports = { encodeProjectPath, belongsToFolder };
