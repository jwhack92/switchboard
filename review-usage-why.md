# review-usage-why: a fresh look at what used a limit

Start from `origin/integ/features-after`. The merge "claude/usage-why" brought 3 commits (1bfb6143, d7d57675, b9e25f40), 28 files, by one author within half an hour. The numbers must be right, or say that they are not.
1. Work out by hand, for small made-up histories, what the page must show, then compare: an hour that a limit ended in, two limits that rise at once, one per family of models, a week that begins in the middle of an hour, the change of the clocks, a time zone of a half hour, a gap while the app was closed or the computer slept, a number that goes down, another account signed in, a reading that fails or says 0, tokens written to disk minutes late, agents and workflows whose session is gone, the same session in two places.
2. "Not from this computer" says that somebody else used it. When is that wrong? It must rather say nothing.
3. The line that names the session which most likely did it: when is the wrong one named? Never more than once an hour, never for a limit that fell, never at the start, not in every window.
4. The store: old versions of the database and back, two copies of the app, a full disk, 15 days with a reading each minute: size, time of the query on a year of tokens with 6,000 sessions, and what the main thread waits.
5. Is it clear on the page to someone who opens it the first time in a hurry? Cut words that do not help.
Repair what you can show, each with a test that fails without it; the smallest change. Say what held. Suite and `npm run smoke -- --all` at the end.
