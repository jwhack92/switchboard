# Job: a limit for the copies of pinned sessions

Start from `origin/integ/features-next`. Your branch: claude/kept-copies-limit.

A pinned session gets a copy of its transcript in the folder `kept-sessions` beside the database, so that "Delete for good" cannot lose it (`session-keep.js`, the table `kept_sessions`). Nothing limits that folder today. Its user has 1.5 GB of data in all and runs 5 to 20 sessions a day, so it can grow past everything else.

**The user decided (2026-12-22): at 2 GB in all, the oldest copies go first.** Build exactly that:
- Count the size of the folder as the copies are written and when the app starts (not by reading every file each time: keep the size of each copy where its row is, and correct it when a file is missing or another size).
- Over 2 GB: delete the oldest copies, by the time the session was last used, until it is below again. Never the copy of a session that is pinned right now, is open, or whose session file is gone (those are the ones the copy exists for): take the next one instead, and when nothing may go, keep the folder as it is and say so.
- One line in the status bar when something was deleted, not one per file, with how many and how much; a second deletion within the hour says nothing again. Never a dialog.
- The limit stands in the global settings as a number with "2 GB" as its value, between 500 MB and 50 GB, and `settings-carry` carries it like the others. The text says in one short sentence what is deleted when it is passed.
- Nothing is deleted while a copy is being written, and a delete that fails (a file held open by a virus scanner) is tried again later, never endlessly.

**Also missing, write it too:** a test that "Delete for good" really deletes the kept copy as well, for a pinned session, for one whose pin was taken off, and for one whose copy is already gone.

Tests first, with real files on the disk, including: the folder over the limit at the start; a copy larger than the whole limit; a row without its file; a file without its row; the folder on a read-only disk; a path with accents. A smoke check that the status line comes once. A Help entry and one paragraph where the kept copies are described in docs/. Windows: files that are held open, and paths over 260 characters.
