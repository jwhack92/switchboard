# claude/several-attempts: one task for several sessions, and the best result stays
Start from origin/integ/features. You have about two hours: push finished steps early, and end with something whole.
For a hard task the user lets two to four sessions try it, each in a worktree of its own, and takes the best. That is much handwork today.
- **Several attempts…** beside New session: the text, the folder, how many (2 to 4), and for each its model and effort. It makes a worktree and a branch for each (the way that is there: git-worktrees-view.js, its main part) and starts them. They stand together in the list under the name of the task, with what each does now.
- **Compare**: a page with one column for each attempt: state, time, tokens, commits, files with + and -, the last answer; below it the files, and for one file the diffs beside each other. Open the session, or a terminal in its folder, from there.
- **Keep this one**: the others are stopped after a question, and their worktrees can be removed with all the checks the Worktrees view has (never something uncommitted without saying it). The one that stays is an ordinary session.
- Nothing is merged or pushed by the app.
