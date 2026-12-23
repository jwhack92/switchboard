# random-user-5: someone who does everything at once, on tonight's version

Start from `origin/integ/features-after` as it is when you start. There is a random user in the smoke set (scripts/random-user/, `npm run smoke -- --random`): read how it chooses steps, what it checks after each, and how a run is repeated by its seed.

Much came in tonight that it does not know: the header of one line with "…", notices and lines in the status bar, the card with details, "show fewer", places kept after a filter and a search, a file that Claude opens as a tab, quitting on a slow computer, a paused list of next messages, a name shared by the parts of one work, the graph of notes, start sets. 
1. Teach it these as steps, and the rules that must hold after every step whatever was done: the keyboard is somewhere that can be seen; no button lies under another one; a click acted on what was seen (what is named in a question is what is stopped); the list did not move by itself; nothing was sent to a session that was not asked for; what is on screen of a terminal is what its program printed; no error in the log; no box without a way out; the header is one line where there is room.
2. Three windows at different sizes and scalings, 14 sessions of which some print, ask, end, reach a limit; reloads, closed and reopened windows, a second start of the app, the CPU slowed at times.
3. Run it for as long as is sensible: many seeds, some hours of processor time in all, several at the same time as far as the machine carries them without making faults of its own. Shorten each failing run to its fewest steps, find the cause, repair it with a test that fails without it.
4. Add the best twenty seeds as a lasting check that takes less than two minutes in --all.

In the report: how many steps, what was found and repaired, the shortest way to each fault, what was the fault of the random user itself.
