# Job: is it still as fast as yesterday?

Start from `origin/integ/features-next`. Your branch: claude/start-and-paint.

About fifty branches came into this line in one day: notes that are indexed, sessions that keep running, pull requests, a watch over the handoff files, a small window, more signals, more checks. Each was measured alone, if at all. Nobody has measured what they together did to the two things the user feels every day: how long until the window shows the list, and how long until a press does something.

Measure in the real app under xvfb, with the stand-in, both on `origin/integ/features-next` and on `b5bfedf4` (the version its user runs today; its data folder is made by the newer one first, then opened by both, as docs/upgrade.md allows), with data of a real size: 3,000 sessions in 60 projects, 20 scheduled tasks, 2,000 notes in three folders, 5 windows.
1. From the start of the program until the list stands; until the first session can be clicked; until a session that runs is drawn; how much the main process and the first window use then.
2. After the start, while nothing is done: what runs in the first minute (timers, reads, git calls, scans), and what main's threads do.
3. A press: open a session, switch a tab, open the grid, open Git, open the search and type four letters, open the Memory tab, open a note. Each as the time from the key to the first frame that shows it, ten times, with the median and the worst.
Each number three runs, and say which were measured on a busy machine.

Then **repair the three worst**, largest first, at their cause: something read at the start that nobody needs yet, something read again that was there already, work in the first window that could wait, a view built whole that could be built as far as it is seen. Nothing may become wrong to become fast; no setting that turns it off. Tests first where behavior changes, and a measurement again after the repair.

The report has, at its very top in five lines: what is slower than in b5bfedf4 and by how much, what is faster, and what you repaired. Numbers, no adjectives.
