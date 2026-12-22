# linux-keep: two smoke failures that every Linux run has

Start from `origin/integ/features-next`. Two runs of other jobs and GitHub's own job report these; each was the same on the start commit.

1. `xvfb-run -a -s "-screen 0 1920x1200x24 -noreset" node scripts/smoke/run.js --keep --out <dir>`: "when the process that keeps them is killed they say so, and the next start offers to reopen them" waits 8 s for the question "Reopen 4 sessions in 3 windows from last time?". The check after it then fails too. On Windows the same version passes. On the older commit bbf11692 (two windows, "Reopen 3 sessions in 2 windows") it was written on Linux and passed.
   - Find out what the app does say (screenshot, `app.log`, the stored `sessionRestore`), and whether the app or the check is wrong. A session, a window or its place that is lost when the keeping process and then the app are killed is a fault of the app: repair it there. Try the ways around it too: the app killed first, both at once, three windows and one of them closed before, a plain terminal among them.
   - Look with care at session-restore.js, session-restore-plan.js, kept-sessions.js and what notes a session that ended with its keeper (`lost`). Timing counts: the record is written with a delay.
2. "a start while another program has the database waits, and starts anew when it is free" fails on GitHub's Windows runner every time: the start that waited ended with exit code 0xC0000005 (access violation). You have no Windows. Read what this start does between the wait and its end (main.js, the database wait, `app.relaunch`, `app.exit`, what is loaded or running by then: workers, better-sqlite3, a window), and say which order could crash natively, for example a database, worker or window still in use while the process exits. Repair an order that is wrong on its face, with a test; otherwise only report.

Then run `--keep` ten times and say how many passed. Report also what you could not settle.
