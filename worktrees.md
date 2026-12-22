# claude/worktrees: keep order among worktrees
Start from origin/integ/features (newest). Read worktree-folder.js, worktree-possible.js, worktree-data-dir.js, public/worktree-groups.js, git-off-main.js and the Git tab first; look what is there by now. Who works with many sessions has twenty worktrees after a month and does not dare to delete one.
1. On the Git tab of a project a list "Worktrees": folder, branch, last commit and its age, sessions in it (running, last used), files not committed, commits that are on no other branch and not pushed, and its size on the disk when the user asks for it. Read with git's own commands, never one process per row at once: the limits the other places use, nothing while the page is hidden.
2. For each: open a session there, a terminal, its changes, the folder in the file manager.
3. "Remove…" only through `git worktree remove` without --force, and never for the main one, one with a running session, a locked one or one with files not committed or not tracked (say which, and how many): then the button says why not. The question names the branch and that the branch stays. Links (junctions) inside a worktree, such as node_modules on Windows, must never be followed: check for them before and refuse with a plain sentence if there is one that leads outside.
4. "Clean up…": all that are safe by the same rules and whose branch is merged into the main one, as a list with checkmarks, none set at first.
5. `git worktree prune` for those whose folder is gone, after a question.
6. A new worktree: name of the branch, from which one, where; then a session in it. What a name may be is checked before.
Every rule of 3 has a test with a real repository in a temporary folder. The app itself never removes anything unasked. main.js: only the channels.
