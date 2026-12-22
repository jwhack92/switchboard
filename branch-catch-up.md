# Job: bring a session's branch up to date

Start from `origin/integ/features-next`. Your branch: claude/branch-catch-up.

A user runs 5 to 20 sessions, many in worktrees with a branch each. While they work, the main branch goes on, and nobody sees which of them have fallen behind until the merge or the pull request has a conflict. "Merge into…" (git-land.js, with a look before and undo after) brings a branch into another. The other direction is missing.

1. **Show it.** Where a branch of a session or a worktree is shown (Worktrees view, Git tab, the page of a session's work, the dialog that makes a pull request), say how many commits it is behind the main branch at origin as far as this computer knows, and since when that was looked at. Nothing fetches by itself. A "Fetch" button (one for the repository) gets the newest state; without an answer or with a refused sign-in it says so.
2. **"Bring in main…"** there and in the menu of the session where its other branch entries are: the same dialog and the same code as "Merge into…", the other way round: what comes, whether it fits, in which files it does not, undo afterwards. No rebase, no force: that rewrites what others may have.
3. **While a session works in that folder, do not touch it.** git-land.js knows that rule already: offer then "Ask the session to do it", which puts a message into the list of next messages ("Merge origin/main into this branch, then run the tests…"), and after a conflict likewise: the files it did not fit in, "Ask the session to solve it".
4. For several: in the Worktrees view, select more than one and bring them all up to date, one after the other; those that do not fit are left as they are and named at the end.

Use what is there (git-land.js, next-messages.js, pull-make.js for the remote): no second way to merge, fetch or type. Works with a repository without a remote (then the local main branch counts). Fast with 60 worktrees: no git process for each of them that one call could answer. Tests with real repositories on the disk, a smoke check, a Help entry, a paragraph in docs/reviewing-changes.md. Remember Windows: a held file, `core.autocrlf`, long paths, and git processes that take a quarter of a second each: keep the tests small.
