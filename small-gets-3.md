# claude/small-gets-3: eight things other versions of this program have
Start from origin/integ/features (newest). Look first whether each is there by now, build what is not, one commit and one test each. Look at how the page does the like already and use that.
1. The list of changed files in the Git tab as a tree of folders, by a button, kept. Counts at each folder, one click to stage or unstage a folder through the code that is there.
2. Bookmarks in the messages of a session: mark a message, a list of the marks, jump to it. Kept with the session's own data of this app, never written into the transcript.
3. "Delete for good" for an archived session: its transcript and what belongs to it go to the recycle bin (shell.trashItem), after a question that names the title, the size and the last use. Never for one that runs or that another program has open; never a delete that skips the bin.
4. A project whose folder was moved or renamed: its page says that the folder is not there and offers "It is here now…"; plans, tracks, tasks, attached folders, settings, stars, schedules and saved launch options go with it. The transcripts of Claude Code stay where they are; say in the question that its old sessions stay in the list under the old folder, and why.
5. The options a session was started with (permission mode, model, added folders, and what else the dialog offers) are used again when it is started again from its row, and its menu shows them.
6. Skills of a project and of the user in the list of agent files, with their description.
7. A file that is edited beside its diff: when the session writes the same file meanwhile, say so and offer both ways; never overwrite in silence. Look what the editor has for that already.
8. A switch in the settings for a detailed log, that goes off by itself after a day, with "Show the log" beside it.
main.js: only what a channel needs.
