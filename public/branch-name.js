// branch-name.js: whether a new branch can have a name, in words for whoever
// types it. The rules are git's own (git check-ref-format), and those of Windows
// for a file, because git keeps a branch as one. The dialog asks at each letter
// (git-worktrees-new.js), and main once more before git is started
// (git-worktrees.js), which also asks git itself. Pure.

/** Why not, as a sentence, or '' when it can. */
function branchNameProblem(name) {
  if (typeof name !== 'string' || !name) return 'Enter a name for the branch.';
  if (name.length > 200) return 'The name is too long.';
  if (/\s/.test(name)) return 'A branch name cannot have spaces.';
  const bad = /[\x00-\x1f\x7f~^:?*[\\"<>|]/.exec(name);
  if (bad) return bad[0] < ' ' || bad[0] === '\x7f' ? 'The name has a character that cannot be seen.' : `A branch name cannot have the character ${bad[0]}`;
  if (name.startsWith('-')) return 'A branch name cannot begin with “-”.';
  if (name.includes('..')) return 'A branch name cannot have two dots in a row.';
  if (name.includes('@{') || name === '@' || name === 'HEAD') return 'Git uses this name for something else.';
  const parts = name.split('/');
  if (parts.some((part) => !part)) return 'A “/” needs a word before and after it.';
  if (parts.some((part) => part.startsWith('.') || part.endsWith('.'))) return 'No part of the name can begin or end with a dot.';
  if (parts.some((part) => /\.lock$/i.test(part))) return 'No part of the name can end with “.lock”.';
  if (parts.some((part) => /^(?:con|prn|aux|nul|com\d|lpt\d)(?:\.|$)/i.test(part))) return 'Windows keeps this name for itself.';
  return '';
}

/** The folder a branch gets when nobody names one: fix/login → fix-login. */
const folderNameOf = (branch) => branch.replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^[-.]+|[-.]+$/g, '');

if (typeof module !== 'undefined' && module.exports) module.exports = { branchNameProblem, folderNameOf };
