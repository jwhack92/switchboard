# Job: the last three things other forks have and this one does not

Start from `origin/integ/features-next`. Your branch: claude/fork-gaps.

A catalog of 70 forks was gone through yesterday; all but three of their features are in this line now. These are the three, as their forks describe them. Decide for each whether it is worth building here, build the ones that are, and say plainly why you left any out.

1. **A queue of merges** (jblaak): "Merge into…" is there with its look and its undo, but several branches into one target have to be done one after the other by hand. The user has 5 to 20 sessions and merges a handful each day. Build a queue only if it needs no new way to merge: the same look, the same code, one after the other, with what happened per branch at the end, and a stop that leaves the rest undone. Nothing may run while a session works in the folder.
2. **Pull requests by worktree** (small-forks-upstream): the app knows the pull request of a session. A worktree, not a session, is what a branch belongs to; a worktree whose session has ended shows nothing. Show the pull request and the state of its checks on the worktree itself, from what is already asked for, without asking GitHub more often.
3. **The issues of a repository** (jblaak): the app reads pull requests and the logs of their checks, but not issues. Judge honestly whether a user of THIS app wants issues in it: it is a session runner, not a GitHub client. If yes, the smallest useful thing only: the issue a session names in its branch or its commits, by number, read with `gh`, shown where its pull request is shown. If no, say so in the report and build nothing.

Rules: no new dependency, `gh` as the code there uses it, nothing may ever reach a real server in a test. Tests first, a smoke check for what can break by wiring, a Help entry with `also:` words and a paragraph in docs/reviewing-changes.md for what you build. If you build nothing, say what you would need to know to decide.
