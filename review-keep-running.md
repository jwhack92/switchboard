# Job: sessions that stay alive without the app: try to make them lose work

Start from `origin/feat/keep-running-2` (NOT from integ/features-next): `git fetch origin && git checkout --no-track -b claude/review-keep-running origin/feat/keep-running-2`. Do not push to that branch, only to your own.

It lets Claude sessions and plain terminals go on when Switchboard is closed: a process of its own holds the terminals, and the next start takes them back. Read `docs/keep-running.md` and the commit messages (`git log --no-merges --format='%h %s%n%b' origin/integ/features-next..HEAD`) first: they say what is guaranteed. The files are terminal-holder*.js, its client, windows-job.js, session-handover.js, session-restore*.js and what main.js wires. This is the feature its user wants most, and the worst that can happen is that a session's work is lost or that something runs that nobody can see or stop. Assume each guarantee is broken somewhere and prove it in the real app under xvfb with the stand-in:

- **Lost text or lost turn**: a session that works at the quit and finishes while the app is closed; one that asks something then; more than 4 MB printed meanwhile; the app killed instead of quit; the holder killed; both killed; the holder killed while a session writes; the computer "restarted" (every process gone); two starts of the app at once; a start while the holder is still ending.
- **Which window, which project**: three windows open at the quit, one of them hidden; a session moved to another window just before; a session whose id changed while the app was closed; a session set aside; a plain terminal; a session in a worktree that has gone.
- **Nobody can see or stop it**: a session that ends while the app is closed, and its last words; the holder that outlives a session; a process left over after the setting is turned off; the file in the `terminals` folder (does it hold a password, how large can it grow, is it deleted); a session that costs plan while nobody looks.
- **Two owners**: the old holder of an older version; the app started twice; a session resumed in a terminal meanwhile; `claude --resume` of the same id.
- **The setting**: turning it on while sessions run, turning it off while kept sessions run, carrying it to another computer (settings-carry).

Repair what is real at its cause, test first, small changes, and never make a quit wait on something that can hang. Say in the report: what you proved, what you could not break, and what you would not let a user do until it is repaired.
