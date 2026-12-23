# review-busy: a fresh look at the repairs for a very slow computer

Start from `origin/claude/busy-computer` (4dc96bfe), and merge `origin/integ/features-next` into your branch first. Its 9 commits change 73 files: git answers, the Git tab, token queries, search, replace, quitting, stops and limits of sessions. One author wrote and tested them in half an hour. Read the messages (`git log origin/integ/features-next..origin/claude/busy-computer`), then try to break them:
1. Quitting (quit-question.js, quit-wiring.js, quit-work.js, driver-custody.js): the app must always be able to quit, and never without a word while something works. No page answers; one of three answers; a page crashed; the box of the system is open and the user quits again, logs off, or shuts Windows down; a session ends while the box stands there.
2. Token store (token-usage.js): waiting for the thread instead of counting in main. A thread that is dead and says nothing, one that dies ten times, Rebuild meanwhile, the tidying meanwhile. Does the usage page ever stay empty for good, are rows ever lost or counted twice?
3. "No answer" told apart from "no" (git.js, git-worktrees.js, git-land.js, session-attempts.js, start-sets-run.js): every caller of a changed function, also those the branch did not change: does one now take null or an error for a yes? Above all everything that deletes: a worktree, a branch, a file.
4. Answers out of order (git-changes-view.js, project-git-view.js, branch-behind.js): an old answer of another folder or of another branch must never stand on screen; press Commit, Discard or Stage while an old list is shown: does it act on what the user sees, and never on something else?
5. Tries that repeat (write-whole.js, session-elsewhere.js, search-store.js, next-messages.js, halt-lift.js): does one ever send a message twice, go on for ever, or hold up the quit?
6. With a fast computer: is anything slower than on features-next, and does any new line flicker for a moment?

Repair what you can show, each with a test that fails without it; the smallest change. Say what you attacked that held. Suite, `npm run smoke -- --all` and `--busy` at the end.
