// git-discard.js: "Discard changes…" in the Changes view (git-changes-view.js): the
// question before it, and what is said after it.
//
//   gitDiscardKind(change)   what becomes of a file; main goes by it too (git-discard.js in the root)
//   createGitDiscard({ ask, seen, done, say })
//     .discard(changes)      asks, and then has main do it
//
// Main puts what tracked files hold into the recycle bin before it brings back what
// was there, and leaves out a file that is another one than the one on screen.

/**
 *   staged     back to what is staged: something of it is staged, and it was changed after that
 *   committed  back to the last commit; what is staged of it goes too
 *   new        a new file: into the recycle bin
 *   added      a new file that is staged: out of the index as well
 *   renamed    back to its old name
 *   conflict, announced   not from here
 */
function gitDiscardKind({ status, code }) {
  if (status === 'conflicted') return 'conflict';
  if (code === '??') return 'new';
  if ('ARC'.includes(code[1])) return 'announced'; // "git add -N"
  if (code[1] !== ' ') return 'staged';
  return { A: 'added', C: 'added', R: 'renamed' }[code[0]] || 'committed';
}

const gitCanDiscard = (change) => !['conflict', 'announced'].includes(gitDiscardKind(change)) && !change.path.endsWith('/');

const GIT_DISCARD_NAMES = 6; // of each group in the question

/** The question: every group of files with what becomes of it. bin: 'Recycle Bin', or 'Trash'. */
function gitDiscardText(changes, bin) {
  const groups = [
    // Nothing of it is staged: then the index has what the last commit has.
    ['Back to the last commit', (change, kind) => kind === 'staged' && change.code[0] === ' '],
    ['Back to what is staged', (change, kind) => kind === 'staged' && change.code[0] !== ' '],
    ['Back to the last commit, also what is staged', (change, kind) => kind === 'committed'],
    ['Back to the old name, as in the last commit', (change, kind) => kind === 'renamed'],
    [`New, to the ${bin}`, (change, kind) => kind === 'new' || kind === 'added'],
  ];
  const parts = groups.map(([what, isIn]) => {
    const names = changes.filter((change) => isIn(change, gitDiscardKind(change))).map((change) => (gitDiscardKind(change) === 'renamed' ? `${change.path} → ${change.oldPath}` : change.path));
    if (!names.length) return '';
    const shown = names.slice(0, names.length > GIT_DISCARD_NAMES + 1 ? GIT_DISCARD_NAMES : undefined);
    if (changes.length === 1 && !names[0].includes(' → ')) return `${what}.`; // the title has its name
    return `${what}:\n${shown.join('\n')}${names.length > shown.length ? `\nand ${names.length - shown.length} more` : ''}`;
  }).filter(Boolean);
  // Without those that are gone from the disk.
  const held = changes.some((change) => ['staged', 'committed'].includes(gitDiscardKind(change)) && !change.code.includes('D'));
  if (held) parts.push(`What ${changes.length === 1 ? 'the file holds' : 'the files hold'} now goes to the ${bin} first.`);
  return parts.join(changes.length === 1 ? ' ' : '\n\n');
}

/**
 * ask(files)      promise of { changes, left, bin } or { error }
 * seen(change)    the stamp of what is on screen for it
 * done(changes, text, state)   the new list, what was done, for the box below the list, and the rest of what git says now
 */
function createGitDiscard({ ask, seen = (change) => change.stamp, done }) {
  let busy = false;

  async function discard(chosen) {
    const changes = chosen.filter(gitCanDiscard);
    if (busy || !changes.length) return;
    busy = true;
    try {
      // As they are on screen now: the list may be read again while the question is open.
      const files = changes.map((change) => ({ path: change.path, code: change.code, oldPath: change.oldPath, inIndex: change.inIndex, stamp: seen(change), listedAt: change.listedAt }));
      const bin = window.api.platform === 'win32' ? 'Recycle Bin' : 'Trash';
      const title = changes.length === 1 ? `Discard the changes of “${changes[0].path}”?` : `Discard the changes of ${changes.length} files?`;
      if (!await confirmDialog(gitDiscardText(changes, bin), { title, confirm: 'Discard', danger: true })) return;
      let answer;
      try { answer = await ask(files); } catch (err) { answer = { error: err?.message }; }
      const left = answer?.left || [];
      const count = changes.length - left.length;
      const what = changes.length === 1 ? changes[0].path : `${count} ${count === 1 ? 'file' : 'files'}`;
      const where = answer?.bin ? ` In the ${bin}: “${answer.bin}”.` : '';
      if (answer?.changes) await done(answer.changes, count > 0 || where ? `${count > 0 ? `Discarded: ${what}.` : 'Nothing was discarded.'}${where}` : '', answer.state);
      const why = answer?.changes ? gitLeftText(left) : answer?.error || 'Git gave no answer.';
      if (why) await alertDialog(why, { title: left.length > 1 ? `Not discarded: ${left.length} files` : 'Not discarded' });
    } finally { busy = false; }
  }

  return { discard };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { gitDiscardKind, gitCanDiscard, gitDiscardText, createGitDiscard };
