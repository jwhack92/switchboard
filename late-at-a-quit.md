# late-at-a-quit: what is still told or written when the database is closed already

Start from `origin/integ/features-later` (69d4806a or newer).

Seen on Windows at the end of a quit with 8 sessions running, in the log of the app, in this order:

    [quit] 8 terminals ended in 26 ms
    [main-fault] crumb name=will-quit          (the second one: the databases are closed in it)
    [next-messages] not saved: TypeError: The database connection is not open
        setSetting (db.js) < write, keep, pause, changed (next-messages.js) < onChange (main.js) < changed, noteExit (session-signals.js) < main.js, the exit of a terminal
    [next-messages] session=... paused, 2 left: The session has ended.

So the end of a terminal was told after `quit-wait.js` had said that all have ended, and what it changed was not saved. `launches.whenAllEnded` (pty-spawn.js) knows the end of the program; node-pty tells `exit` when the output closes too, which can be later.

1. Find out from the code, and with a test that has the order above, what is lost by it: the list of next messages and its pause, the state of a session, marks, counts, the copy of a session, the list of what was open. What does the next start show that is wrong? If nothing, say so with the reason, and only the noise in the log is the fault.
2. Everything else that can write or send after the databases are closed: go through what listens to the end of a terminal, timers, watchers, workers, and answers of pages. A table: what, when, what is lost, seen or only possible.
3. Repair at the root if there is one (for example: the wait is over when each terminal has told its end, with a limit of a second, so that a quit never takes longer than now for a terminal that tells nothing), not with a try around each write. A quit must not get slower in the usual case: measure 20 quits with 14 sessions before and after.
4. `--quits 60` of the app checks before and after, and the whole suite.

A quit that hangs is worse than a pause that is not saved. When in doubt leave the order as it is and report.
