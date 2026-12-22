# Job: the earlier text of a terminal is gone after some minutes

**NEWEST, read this first: a cause has been found by reading.** The word "unbox" of the stand-in cleared the screen and left only the prompt (after-limit.js and plan-use.js sent it to "Count the spaces" and to the session in my-app). It is replaced in the newest `origin/integ/features-next` ("a stand-in that leaves its box says again that it is ready"): start from that. What is left for you: prove in one full run of the second set that this was all of it, and then the second half of this job, which is the part that counts now: the test that shows that the app itself never loses a line, through every way below, in random order.

Start from `origin/integ/features-next`. Your branch: claude/text-gone.

**What was seen, on Windows, in a full smoke run (scripts/smoke, `--all`).** Three checks look for the text "stand-in ready", which the stand-in for claude prints first, in a terminal that has been open for some minutes. It is not in the terminal any more. Run alone, soon after the start, two of the checks pass. So either the text above is lost while the app runs (a real fault: a user would lose what a session said), or the stand-in or the checks do something that removes it. Nobody knows yet which.

New: it is not rare. In three full runs in a row the session "Count the spaces" had an empty terminal at the same stage of the second set (scripts/smoke/more.js), also where no check failed on it. So one step of that set does it every time. Begin there: print the length of the buffer of that terminal after each check of the set. Another computer looks for the same on Windows; when it does not happen under Linux at all, say so early in the report, with the proof, and end.

**Find the cause, by proof, not by reading alone.** Every way by which text can leave a terminal of the page:
- scrollback-pack.js and everything else that puts away, packs or gives back the text of terminals not on screen, also when it happens twice, while output arrives, at another width, and in the grid;
- `\x1bc`, `\x1b[3J`, `clear()`, `reset()`: who writes them and when (public/open-failure.js writes one);
- a window that opens, takes a session over or is reloaded: what main keeps of the output (limit, cut in the middle of a sequence) and what of it is replayed;
- the scrollback limit, a resize and reflow, a switch to the alternate screen and back;
- what the stand-in itself prints after a resize or a new prompt.
Write a test that opens a terminal with numbered lines, does each of these in the real app under xvfb (short timers through whatever setting or hook there is, not minutes of waiting), and compares the whole buffer before and after, line by line. A random order of these steps with a seed finds more than single steps.

**Repair** what loses text, at its cause, test first. When the checks are at fault, repair the checks and say exactly which line of which file removed the text. Say in the report what you proved, what you only suspect, and whether the fault is also in `origin/feat/multi-window-session-tearoff` (the version in use today).
