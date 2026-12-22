# claude/tidy-sessions: a page to tidy up old sessions
Start from origin/claude/small-gets-3 (`git checkout --no-track -b claude/tidy-sessions origin/claude/small-gets-3`): it can delete an archived session into the recycle bin (session-delete.js). Somebody who uses the app for months has thousands of sessions, most of them of no use any more, and only row by row a way to deal with them.
Build the page "Tidy up sessions", opened from the View menu and from the quick switcher:
- All sessions, running ones left out: name, folder, last used, messages, size on disk with that of its agents. Sorted by any of them. Filters: archived or not, older than 1, 3, 6, 12 months, fewer than 3 messages, folder gone, started by a program (`claude -p`, schedules). The search box of the app is not needed here; a filter by words of the name is.
- Choose rows with a click, Shift+click, Ctrl+A, the keyboard. What is chosen is counted, with its size.
- **Archive**, **Take out of the archive**, **Delete for good…** (archived ones only, with the rules of session-delete.js for each one, one question for all, that names the number, the size and the newest of them). A long run shows how far it is and can be stopped; at its end it says what was done and what was not, and why.
- Pinned sessions, those with a label, and those that a project, a schedule or another session's history points to have a mark and are never chosen by Ctrl+A or a filter alone.
- Fast with 10,000 sessions: rows only for what can be seen, sizes read in a worker, a few at a time, and shown as they come.
- Archive and unarchive can be taken back with one Undo.
Tests, a smoke check, keyboard and screen reader names, README, Help news. Keep to new files and few lines in the old ones: other branches touch them.
