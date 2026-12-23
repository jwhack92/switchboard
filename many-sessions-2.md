# many-sessions-2: twenty sessions that all work, and the app stays quick

Start from `origin/integ/features-after`. The user has 14 to 20 sessions in three windows, all day, many with agents that write to disk all the time. Earlier work made much of this fast (scripts/measure-*.js, docs, git log --grep perf): do not measure the same again, look for what is left.
1. A scene: 20 sessions with stand-ins, 14 on screen or open, each writing its transcript and printing at the speed of real ones, 40 agents, workflows, git folders that change, for ten minutes; the CPU at quarter speed too. Record in the main process, in each page and in helper processes: longest time without an answer, processor time per minute by function, memory at the start and the end, writes to disk, processes started per minute.
2. By what the user feels: a key until its letter, a switch of session, a scroll, a click in the list, the quick switcher, a search. Median, 95th of 100, and worst.
3. The three largest costs that are left: repair them, each measured before and after with the same scene run three times, and the smallest change. A gain under ten percent of its number is not worth a change: say so instead.
4. What grows with time (maps by session that nobody empties, listeners, timers): twenty sessions opened and closed a hundred times.
Each repair with a test. Nothing may be shown later or wrong because of it. Suite and `npm run smoke -- --all` at the end.
