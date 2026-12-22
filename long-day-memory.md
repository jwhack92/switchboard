# Job: a day without a quit

Start from `origin/integ/features-next`. Your branch: claude/long-day-memory.

Its user leaves Switchboard open all day, with 5 to 20 sessions, three windows, sessions started and ended, windows opened and closed, views switched all the time. Nobody has measured what that does to the app over hours.

Measure in the real app under xvfb, with the stand-in, over a run that does in a few minutes what a day does (say 200 rounds): open and close sessions, open and close windows, switch tabs and views, open and close the file panel, the grid, Git, Plan usage, the search, run tasks, print much output. After every 20 rounds write down: memory of the main process and of each page (`process.memoryUsage`, `webContents` counts), the number of listeners on `app` and on the busiest emitters, open file handles, running timers and intervals, terminals and node-pty workers, rows in the caches of main (signals, files, work, scrollback), and the time the page needs to answer.

Then repair the three worst growths, largest first, at their cause: something that is added and never removed (a listener, a timer, a watch, a row in a Map, an entry in a page), something that is read again and again and kept, something that grows with the number of sessions ever opened instead of those open now. Test first: a test that fails on the old code because the thing grows, and passes because it does not.

Say in the report, in a table, what grew per 20 rounds before and after, and what you would do next. Nothing may become slower to save memory; say so where you had to choose. If nothing grows, say that with the numbers: that is a good answer too.
