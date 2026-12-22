# Join "fewer git steps" with the features line

Two lines of work changed the same code and must become one, with nothing of either lost:

- `origin/claude/fewer-git-steps`: the Git views start fewer git processes (History 4 instead of 11, a commit reads what follows it in one go, worktrees share the read of a repository).
- `origin/integ/features-next`: among much else the review of the commit box. It made the commit code safe against odd cases: git ended by its time after the commit was made (`canBeMade`), a session that commits at the same moment (`commitSince`), a list that cannot be read afterwards (`listOf`), a draft that was changed while the commit ran, `waiting` turns stopped before the root is known.

Work on a new branch `claude/join-git-steps` made from `origin/integ/features-next`, and merge `origin/claude/fewer-git-steps` into it (`git merge --no-ff`). Wait for no one: if that branch gets more commits while you work, merge them at the end too.

Conflicts are in git-commit.js, git.js and public/git-commit.js; look also at what merged without a conflict but no longer fits (git-land.js, git-stage.js, git-edit.js and git-partial.js use git.js too).

Rules for the join:
1. Safety wins. Every case the review's tests cover must still pass, with the tests as they are. A test may only change where it counted git processes or named an answer that has more fields now.
2. Then speed: keep each saving that does not weaken a check. Where a check needs one more git process, keep the check, and say so in the commit message with the new count.
3. In `commit()`: when git said yes, the commit is made, also when it cannot be looked up; when git was ended, look whether it was made, also when a session has committed on top of it.

Run all test files whose name begins with `git-`, `test/undefined-names.test.js`, `test/module-members.test.js` and the smoke steps for the Git views. Count the git processes of: opening the Git view, opening History, one stage, one commit; before (features-next) and after. Put the numbers in the report.
