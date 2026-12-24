# electron-44-after-cards: the change to Electron 44, on top of today's version

Start from `origin/claude/electron-44-next` (5b4b444d) and merge `origin/integ/features-later` (5b941543 or newer) into it, on your own branch. Read `docs/electron-44.md` first: it says what the change is, why each line of it is there, and what the checks said.

Since that branch was made some 270 commits came: the active sessions stand on top of the list as cards, git is asked for several things side by side, crashes and quits keep more, the upgrade trial runs on Windows too. The change to Electron 44 is to become an update of its own, right after today's version. So the result is today's version and nothing else but that change.

1. Merge. In a conflict today's version wins, and the change is made in it once more where it is needed. `package-lock.json`: take today's, then `npm install` with the versions of the branch, and look at the difference: no package may change that does not have to.
2. Look for what is new since then and touches what changed between Electron 41 and 44 (the list of those places is in the doc; search the new code for each): dialogs, clipboard, `webContents` and window events, worker threads and `better-sqlite3`, `node-pty`, focus, scaling, printing, menus, `utilityProcess`, removed switches.
3. The whole suite, `--all` of the app checks, `--active-top`, and the upgrade trial from `5b941543` to your branch and back (`scripts/upgrade/run.js`, from an export and not from a worktree). Each failure: does it also come on 5b941543 with the Electron it has? Only what does not is of this change.
4. Speed: start with 3,000 sessions, 20 printing terminals, memory after ten minutes, with both Electrons, three times each. Say the numbers and how far they spread.
5. Bring `docs/electron-44.md` up to date: what a user on Windows does to get it, in order, and what has to be looked at on a real Windows computer because Linux cannot say it.

No other improvement in this branch. What you find in today's version itself goes into the report with the exact way to it.
