# Job: "Bring in main…" changes the user's branches: try to make it do damage

Start from `origin/integ/features-next`. Your branch: claude/review-branch-catch-up.

New: `branch-behind.js`, `branch-behind-ipc.js` (if there is one), the changes in `git-land.js`, `git-land-ipc.js`, `public/*` for "Bring in main…", "Fetch" and "so many commits behind". Read their commit messages first (`git log --no-merges -- branch-behind.js git-land.js`): they say what they guarantee. This merges into branches the user works in, and fetches from a remote. Assume each guarantee is broken somewhere and prove it with real repositories on the disk:

- A merge into the wrong branch or folder, or into one that moved between the look and the button; a branch that is checked out twice; a folder whose session has started working since; a submodule; a repository in the middle of a merge, rebase, bisect or cherry-pick; a locked index; `core.autocrlf`, a filter, a hook that fails, a hook that asks for a passphrase; files that were not committed; a detached HEAD; a branch named like an option (`--all`, `-f`), with spaces, accents or a slash.
- Undo: does it take back exactly what was brought in, also after a fast-forward, also when somebody has committed since, also for several branches of which some failed? Never silently more.
- Several at once: one that fails must not stop the rest, and nothing may be half when the app is killed in the middle (`npm run kill-at-any-moment` knows how).
- Fetch: it must never change a file or a branch of the user; no password prompt that waits for ever; a remote that is gone, refuses, or answers slowly; two windows that fetch at the same time; what is told when the sign-in failed, without a token or an address with a password in it in the log or on the screen.
- The count "so many behind": wrong after a fetch, after the main branch moved, with 60 worktrees, with an old git (2.39 counts one by one), with no remote at all.
Nothing in your tests may reach a real server.

Repair what is real at its cause, test first, small changes. Then read the dialog as somebody who sees it for the first time: is it clear what will happen, into which folder, and what Undo would take back? Report what you tried and could not break, too.
