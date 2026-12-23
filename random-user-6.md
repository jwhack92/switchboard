# random-user-6: someone who does everything at once, on the version that is about to be given out

Start from `origin/integ/features-after` as it is when you start. There is a random user in the smoke set (scripts/random-user/, `npm run smoke -- --random`): read how it chooses steps, what it checks after each, and how a run is repeated by its seed.

What came in since it was last taught (random-user-5), and it does not know: settings that are saved as they are changed, with Undo; the new order of every menu with More; short questions with Enter on Cancel; "Archive all" with Undo; the first message for a new session; the sessions that changed a file; a weekday in the search; what is typed in the settings of a project, a schedule or a set and outlives Escape and a reload; programs that start on another thread.
1. Teach it these as steps, with the rules that must hold after every step whatever was done before: a setting on screen is the one in the file, in every window; what Undo says is what it puts back; what somebody typed anywhere (a message, a name, a note, a field of the settings, a commit message, a search) is there again after Escape, another view, a reload, a closed window; what is named in a question is what is stopped or archived; a program that was ended is gone, and nothing else is; the list did not move by itself; no error in the log; no box without a way out.
2. Three windows at different sizes and scalings, 14 sessions of which some print, ask, end, reach a limit; reloads, crashes of a page, closed and reopened windows, a second start of the app, the CPU slowed at times.
3. Run it for as long as is sensible: many seeds, some hours of processor time in all, several at the same time as far as the machine carries them without making faults of its own. Shorten each failing run to its fewest steps, find the cause, repair it with a test that fails without it.
4. The best twenty seeds stay as a lasting check that takes less than two minutes in --all, in place of the ones there now where they find more.

In the report: how many steps, what was found and repaired, the shortest way to each fault, what was the fault of the random user itself.
