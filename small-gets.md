# claude/small-gets: five small things other versions of this app have
Start from origin/integ/features (newest). For each one look first whether it is there already under another name; if so, say where and leave it.
1. After archiving a session or a group, a quiet line in the status bar with Undo for some seconds; Undo restores exactly what was archived, also when it was several.
2. An archived session that is started or opened again returns to the list.
3. A new session with the worktree setting on, in a folder that is no git repository: it starts without the worktree and says so in one line, instead of failing.
4. Typing a full or partial session id, or the number of a pull request that the session created, finds the session in the list search and in the quick switcher.
5. A key that starts a new session in the project of the session in view with the usual settings, if there is none.
Do not change how .session-item rows are built or styled. One commit each.
