// worktree-pulls.js: the pull request of a worktree in the Worktrees view (git-worktrees-view.js).
//
// Main says which one belongs to which worktree (worktree-pulls.js in the root), and how
// it stands is what PullChecks knows already. Nothing here makes GitHub be asked: a state
// that is old says of when it is. Without the switch in the settings there is only the number.
//
// Reads when called: makeEl (utils.js), PullRequests, PullChecks.

(function (root) {
  'use strict';

  const isOver = (pull) => pull?.state === 'merged' || pull?.state === 'closed';

  /** What stands on the button. pull: as PullChecks has it, or null. */
  function labelOf({ number }, { moved }, pull, wordsOf) {
    if (!pull) return `#${number}`;
    // Checks and a merge are about the commit GitHub had.
    return `#${number} ${wordsOf(pull)}${moved && isOver(pull) ? ', other commits here since' : ''}`;
  }

  /** The whole sentence, for the pointer and for a screen reader. */
  function titleOf(link, { by, moved }, pull, wordsOf) {
    return [`Open pull request #${link.number} of ${link.repo} in the browser${pull ? `: ${wordsOf(pull)}` : ''}.`,
      by === 'folder' ? 'A session in this folder opened it. Its branch is not known here.' : '',
      pull && moved ? 'The last commit here is another one than the one GitHub had then.' : ''].filter(Boolean).join(' ');
  }

  /** The button in the row of a worktree, or null. */
  function buildFor(found) {
    const link = found && root.PullRequests.linkOf(found.url);
    if (!link) return null;
    const { PullChecks } = root;
    const pull = PullChecks?.of(link.url) || null;
    const button = makeEl('button', 'wt-pull');
    button.type = 'button';
    if (pull) {
      const sign = makeEl('span', 'pull-sign');
      sign.dataset.kind = PullChecks.kindOf(pull);
      if (pull.oldMs) sign.dataset.old = 'true';
      sign.innerHTML = PullChecks.iconOf(pull);
      button.append(sign);
    }
    button.append(makeEl('span', '', labelOf(link, found, pull, PullChecks?.wordsOf)));
    button.title = titleOf(link, found, pull, PullChecks?.wordsOf);
    button.setAttribute('aria-label', button.title);
    button.onclick = () => root.PullRequests.open(link.url);
    return button;
  }

  const api = { labelOf, titleOf, buildFor };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.WorktreePulls = api;
})(typeof window !== 'undefined' ? window : globalThis);
