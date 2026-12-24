# cards-random-user: long random use with the active sessions on top

Start from `origin/integ/features-later` (69d4806a or newer). The Sessions list begins with cards of the active sessions (`docs/finding-sessions.md`, first section). They are on for everyone, but off in all sets of the app checks except `--active-top` (`activeOnTop` in `scripts/smoke/app.js`), also for the random user (`scripts/random-user.js`, `scripts/random-user/`). So nobody has used them for hours yet.

1. Let the random user run with the cards on, and teach it what is new: the cards, pinned ones below them, the line "All other sessions", the rows behind it, the line of workflows that opens in place, the entry in View menu > Group and order, a search with cards there, two and three windows, sessions that move between them, set aside, archived, renamed, stopped and started again while a card shows them.
2. After each step it compares with what must hold: every active session that is not set aside is there exactly once in the list of its window, as a card or a row; no session is there twice or nowhere; a card keeps its place whatever its session does; the words, the state and the context on a card are those of its session; the count on the line is right; the keyboard is somewhere; the list does not move by itself; no error in a page or in main.
3. At least 40 seeds of 200 steps, and the ones that fail again until the shortest way is known. With 3, 12 and 60 sessions, and with sessions that print all the time.
4. Each fault: a test that fails before the repair, the smallest repair, a commit of its own, pushed at once. Faults of the check itself are repaired there and said so.

No new features. What is a matter of taste goes into the report. Suite and `--active-top` at the end.
