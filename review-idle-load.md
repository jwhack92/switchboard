# Job: does anything stay old on the screen since the app does less?

Start from `origin/integ/features-next`. Your branch: claude/review-idle-load.

`perf/idle-load-features` came in just now (merge d502d45d; look at `git log --no-merges 1ce950b2..d502d45d` and its diff). Before it, the pages asked main every few seconds; now they mostly wait until something is said (public/session-check.js, `whileVisible`, ctx-watch.js, workflow-scanner.js `changesKnown`, session-signals.js, terminal-flush, hidden windows). That saves work, and every such change can leave something old on the screen, for good, in a way nobody notices in a test. This goes to a user with 5 to 20 sessions in three windows, of which one or two are often hidden, minimized or behind others.

Try to break it, in the real app under xvfb with the stand-in:
- for each thing a window shows of a session (running, working, waiting for an answer, finished, error, limit, stopped, did not stop, agents and tasks, context meter, handoff, title, owner window, usage, the number on the taskbar button, age of the last use): which event makes it new now, and what happens when that event does not come: a watch that says nothing (network drives, an overflow of the watch, a folder made later, a file replaced), a window that was hidden when it came, a window that opens or reloads later, a session that changes its id, a computer that slept, a clock that was set;
- a hidden window: does a question still raise its notification, a limit that is over still let sessions go on, a scheduled task still run, an answer from "Waiting for you" still arrive, all at once and not at the next look?
- a window that comes back into sight: is all of it right within a second, without a flash of old state?
- the slow fallback for what no event tells: is there one for each, and how long does the user see something false at worst? Longer than a minute is a fault, except where nobody can see it.
Write the table of this into the report, and a randomized test that compares what each window shows with what main knows, a second after each step, with windows hidden and shown at random.

Repair what is wrong at its cause, test first, without bringing the old asking every few seconds back. Do not rebuild what works.
