# review-newest: try to break the four newest changes

Start from `origin/integ/features-next` (63f6fa80 or later). Merged today and read by nobody but their makers:

1. **Merge several…** in the Worktrees view (public/git-land.js, public/worktree-pulls.js, worktree-pulls.js): branches change, a worktree goes or a session starts to work between ticking and merging; the third of five does not fit; Stop in the middle; Undo after the target moved on; a pull request of a fork with the same branch name; two windows doing it at once. Nothing that is not committed may be lost, and no line may say "merged" that is not.
2. **Stops and removals that ask again** (review-stop-and-worktrees): "Only this turn", stopping a session for its worktree, what keeps a worktree.
3. **The start** (compile-cache.js, note-reads.js, note-reads-db.js): the cache folder is read-only, full, damaged or written by another version or by two apps at once; an update replaces files with the same time and size; a note that changed without another time or size; the cache grows from version to version and nothing clears it.
4. **Closed windows keep their place** (session-restore.js, session-restore-plan.js, window-return.js): quit, crash, two monitors of which one is gone, a session that is in a closed and an open window, a window closed twice.

Attack in the real app and with real git repositories. Repair what is real, each with a test that fails without it. Say what you attacked that held.
