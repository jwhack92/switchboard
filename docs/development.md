# Development, building and releasing

## Setup

What has to be installed is in the [README](../README.md#download).

```bash
npm install        # also builds the native modules for Electron
npm start          # installs a released version if there is one (docs/upgrade.md), bundles CodeMirror and Mermaid, starts the app
npm test           # unit tests
npm run smoke      # starts the real app and checks the main things
```

- `npm run smoke` works on Windows and Linux. It uses temporary folders, invented sessions and a stand-in for Claude, and leaves screenshots. On Linux without a screen: `xvfb-run -a npm run smoke`.
- `npm run smoke -- --day` works a day with 30 sessions in 10 projects and 3 windows in about a minute and a half, checks what must not get lost, and says how long each click took. Not part of CI.
- `npm run smoke -- --busy` is a day on a very slow computer: 20 sessions, busy processors, and a git that sleeps 1 to 5 seconds, for some commands longer than the app waits. It fails when anything on the screen is not true, such as "not a Git repository" of a repository, and prints how long things took. `--cores 2` is how many processors the app gets. About two minutes, Linux only, not part of CI.
- `npm run smoke -- --ways` works in 18 sessions, 8 projects and 3 windows and says how many clicks, keys and seconds six ways between them take. `--app <folder>` does the same in another version, `--size 1920x1080` and `--light` are for its pictures. Half a minute, and part of `--all`.
- `npm run smoke -- --three-wishes` looks at what a session was asked and does now, puts a command into a new terminal, and leaves a message unsent, with the clicks and seconds of each. `--app <folder>` does the same in another version, in the way that it has. A quarter of a minute, and part of `--all`.
- `npm run smoke -- --three-wishes-2` does that for three others: lines of the file beside the terminal go to its prompt, the details say which tests ran last, and lead to the other session that changed the same file. Part of `--all`.
- `npm run smoke -- --three-wishes-3` does that for three more: the whole answers of three finished sessions, a decision for CLAUDE.md, and open points for the todos. Part of `--all`.
- `npm run smoke -- --three-wishes-4` does that for starting and finding: last week's task once more, the session that changed a file, and what was done on a day of the week, among 300 old sessions. Part of `--all`.
- `npm run smoke -- --three-wishes-5` does that for the end of work, with twelve sessions: a wrong line told to the session that wrote it, five that are ended, and what those that have ended left open. Part of `--all`.
- `npm run smoke -- --three-wishes-6` does that for being pulled away and coming back, with twelve sessions in two windows: a message that went to the wrong one, four turns that failed, and the last line one had read. Part of `--all`.
- `npm run smoke -- --three-wishes-7` does that for several sessions on one thing: a plan goes to the one that builds it and to a new one, changed files go to a reviewer, and lines of a file to a session that is not beside it. Part of `--all`.
- `npm run smoke -- --undo-everywhere` makes slips of the hand with real clicks, a wrong row, a wrong place, two in a row, and looks whether Undo brings all of it back, also later and after a reload. Part of `--all`.
- `npm run smoke -- --undo-newer` goes on working before it presses Undo, in two windows: whatever is newer has to stay and be said, and nothing may be offered that is back already. Part of `--all`.
- `npm run smoke -- --one-hour` is an hour with twelve sessions in the grid and in three windows: slips of the hand, two pages that crash, a card out of view that prints, F5 and Close, and an answer for another window. Every line of every terminal has to be there afterwards. Part of `--all`.
- `npm run smoke -- --second --part 2/7` runs one of seven parts of all sets but the first. A push to the branch `check/windows` runs all of them at the same time on GitHub, on the console that Windows 11 has too.
- `npm run smoke -- --surprises` presses what once did something else than a person expects: the lit tab, a menu's own button, the header of the terminal. Part of `--all`.
- `npm run smoke -- --surprises-rest` does the same for starting a session, saved prompts, messages, schedules, tokens, notes and the message history. Part of `--all`.
- `npm run smoke -- --huge-messages` opens a conversation of 12 MB: its first message, a bookmark, a search, a long output, and that nothing of it stays once it is closed. Part of `--all`.
- `npm run smoke -- --calm-screen` looks whether the header of the terminal keeps its height whatever is in it, whether anything that comes by itself lies over the terminal or moves it, and whether what is behind the dots of the pages works. Part of `--all`.
- `npm run smoke -- --calm-menus` looks whether the menus have one order and fit into the smallest window, and whether what stops or deletes something never comes up to where another entry was just clicked. Part of `--all`.
- `npm run smoke -- --moved-things` opens each place that **Where is it now?** in Help names, and finds the old names in the quick switcher, in Help and in the settings. Part of `--all`.
- `npm run smoke -- --calm-projects` looks whether the page of a project says only what is so, whether the first changed file is in sight in a small window, and whether what is not on the page is behind its menus. Part of `--all`.
- `npm run smoke -- --late-comers` looks whether something that comes late (an answer of Git or the disk, a session that begins to work, a notice) puts another button under the pointer. `--late-walk` opens every view with each answer late, one at a time, and lists what moves; its settings stand at the top of `scripts/smoke/late-walk.js`.
- `npm run smoke -- --calm-pages` looks whether plans, memory files and found sessions say each thing once, and whether the place, the open row and the keyboard stay over F5, another tab and back. Part of `--all`.
- `npm run smoke -- --active-top` looks at the active sessions on top of the list: one header for each project, with its + and menu, what the cards say, their colors and short bars, the text a model wrote, what that cost and its switch in the View menu, the two views with the buttons, the key, a search and `Esc`, a workflow with its bar, that no card changes its height when a text, a count or the number of agents changes, the order by hand in two windows, moving a whole project with the keys and the mouse, twelve in a narrow window, and a reload. All other sets have the cards turned off (`Page.open` in `scripts/smoke/app.js`), for they look for rows in their folders.
- `npm run smoke -- --calm-grid` opens the grid with twelve sessions that work, ask, fail and print, at several sizes: rows are whole, the one that asks is filled and moves nothing, the button over the grid leads to it when it is out of view, a card shown alone comes back with every line at the same place, and what cards out of view printed is all there. Part of `--all`.
- `npm run smoke -- --calm-list` looks at twenty sessions of all kinds in the list, at five widths and three scales, in dark, light and high contrast: each kind has its shape, names begin at one place, nothing moves with a state, and no tag is cut to a letter. Part of `--all`.
- `npm run smoke -- --keep` closes and kills the app under sessions that go on, and looks whether the next start has all of it again. Part of `--all`.
- `npm run smoke -- --slow-git` puts a git in front of the real one that waits 0.8 seconds, as on a computer with a security scanner, and goes through all that asks Git: how many calls, how many one after the other, and how long until it is right. `--calls` lists each with who asked for it, `--quarter 1` to `4` runs a part, so that all four can run at the same time. Linux only. What a menu says that is opened before Git has answered is part of `--all`.
- `node scripts/git-gaps.js --seconds 60` lets somebody else commit, write, push, hide or check out something at a random moment between two gits while the app merges, undoes, commits or removes a worktree, and looks whether anything is lost or said wrongly. `--seed 123 --runs 1 --say` shows one run again, and `--app <folder>` does the same with another version.
- `npm run smoke -- --start-and-return` starts the app with twelve sessions that finished, failed, ended, asked or worked while it was away, and looks at what the first look says after a quit, a sleep and a kill. With `--say` it writes down what each window says. Part of `--all`.
- `npm run smoke -- --keys-first` looks on Windows whether the app, the page, the process that keeps terminals and Claude Code have a higher priority than the work that sessions start, and everywhere whether a deleted folder that was watched leaves the main process at rest. Part of `--all`.
- `npm run smoke -- --endurance 40` keeps 20 busy stand-in sessions in 3 windows for 40 minutes, does what a user does in a loop, and says what grows from round to round. Not part of CI.
- `npm run smoke -- --long-day 200` does in about 15 minutes what a day does: sessions, tasks and windows come and end, files, Git, Plan usage and the search open and close. Every 20 rounds (`--every`) it measures memory, listeners, handles, timers and answers, and says how much each grows and which list it is. Not part of CI.
- `npm run smoke -- --full-screens` opens 14 sessions with 3,000 lines in many colors in one window, goes to each, opens the grid and the Notes, and reloads. It fails when that measures characters or lays out the page over and over, when one stop of the page is longer than a second, or when the text of a terminal is another one afterwards. Part of `--all`.
- `npm run smoke -- --only screen-reader` opens every view, menu and dialog and reads what a screen reader is told of it: a control without a name, a place the keyboard cannot reach, a view that leaves it nowhere, or text under 4.5 to 1 (3 to 1 for large text) in either look fails, with the click that showed it. About a minute, and part of `--all`. `SMOKE_TREES=<dir>` also writes each tree as text.
- `npm run smoke -- --ask-notes` asks a knowledge folder: notes, an answer that comes in pieces, its sources, Stop, a follow-up, no answer, and a full session, with a stand-in for `claude`. Part of `--all`.
- `npm run smoke -- --projects-overview` opens all projects at once: the order of the rows, a row to its page and back, a text for them, a session from **+**, and one made by hand. Part of `--all`.
- `npm run smoke -- --folder-page` opens the page of a folder in all ways: its text, its sessions, the search, the files, a new session from its field, and back. Part of `--all`.
- `npm run smoke -- --changes-page` opens the page Changes with two repositories that have a file of the same name: the diffs, the messages, a stage and a commit in one of them, and nothing in the other. Part of `--all`.
- `npm run smoke -- --page-crash` lets the page of a window hang while a session ends, and crash: what one had scrolled to and cleared, the last words of that session, and the one line about it. Part of `--all`.
- `npm run smoke -- --text-kept --seed 1 --steps 50` prints numbered lines into three terminals, sizes, hides, moves, reloads, crashes and closes them in the order of the seed, and reads every line of them after each step: none may be missing, twice or changed. Part of `--all`. `SMOKE_TELL=1` prints each step.
- `npm run smoke -- --full-terminal` fills two terminals past the 10,000 lines they hold, then loads or crashes their page and gives the window other sizes while they print. Every line has to be there, in its order. About a minute, and part of `--all`.
- `npm run smoke -- --stays-old --seed 1 --steps 40` works, asks, moves, ends and reloads at random in three windows, some of them hidden, and compares after each step what every window shows with what the main process knows. Then the same with windows hidden for long, while no watch on a folder says anything, and with the pointer over the sidebar. About two minutes, and part of `--all`.
- `npm run smoke -- --page-speed` measures the page with 1,100 sessions in 54 projects, also slowed four times. `--parts start,fast,slow,older,memory` picks some of it. Compare two runs of one computer. Not part of CI.
- `npm run random-user -- --seed 1 --steps 300` clicks and types at random in the real app and checks after each step what must always hold: the keyboard, the session on screen, the windows, that both say the same, that no file or session is lost, that no program runs unseen, and that the page answers within a second. It makes groups, files, worktrees, labels and prompts, tidies up, sends messages and changes keys and colors, and uses next messages, several attempts, start sets, cloud sessions, merges, replacing in files and the export of the settings. It changes settings and takes them back, archives whole folders, answers questions with Enter alone, stops what is still starting, and types at sixteen places and leaves them by Escape, another view, a reload, a crash or a closed window (`scripts/random-user/kept.js`). It stages, commits, amends and discards, and makes pull requests against a stand-in for GitHub, while a session changes files and branches (`git-hands.js`): no commit, branch or stash may be lost (`repo.js`). It edits files that change on the disk, moves and closes windows with half a line at the prompt, takes messages back, undoes a stop and opens whatever the quick switcher finds (`desk-hands.js`). The same seed does the same again. `--windows 1` or `3` runs it in so many windows, and `--often merge` does one kind of step more often. `--shortest` looks for the shortest list of steps that still fails. `--day` begins as a day with much work does: 14 sessions run in three windows of different size and scaling. Then it also looks at the picture (the header, buttons under each other, the place in the list) and compares each terminal with what its program printed. With `--cards` the active sessions stand on top of the list, as they do for everybody, and it does more there (`card-hands.js`): it drags, pins, renames, sets aside, archives, stops and starts them, opens their workflows, searches and turns the cards off and on. It moves whole projects from their headers. Each active session must be there once, keep its place and say what is so, no project may have two headers on top, and the line of all others must count right. `--sessions 60 --running 60` says how many there are and run, `--prints` lets them print all the time. `--all` of the smoke check has twenty seeds of it, and the shortest ways to the faults it found (`scripts/random-user/seeds.js`), on Linux and without `--program`: about a minute and a half with four processors. `node scripts/random-user/choose.js` chooses the seeds anew, when steps were added. It works on Windows and Linux.
- `npm run kill-at-any-moment -- --seed 1 --rounds 24` renames, archives, edits, commits, merges and more in the real app, kills everything at a random moment of it, starts the app again and checks: what was said to be done is there, nothing is half, no copy, lock or program is left, no message goes twice. `--only discard` repeats one deed, `--tell` prints each kill. About a minute. `--disk` does the same on a full disk and in a read-only folder (root on Linux). Not part of CI.
- `npm run smoke -- --program dist/linux-unpacked/switchboard` checks a built app instead of the source folder. Delete `resources/app-update.yml` from that copy first, so that it looks for no update.
- `npm run try` starts this version beside the one you use, on a copy of its data. [More about it](upgrade.md#a-look-at-it-first)
- `npm run bench` measures the real app with invented data of a heavy user. Its options are at the top of `scripts/bench/run.js`. `node scripts/bench/start.js --app <dir> --app <dir>` compares how two checkouts start.
- `node scripts/bench/features.js --against <folder>` runs this version and an earlier one, a checkout in that folder with its own `npm ci` and `npm run bundle:codemirror`, with the same 3,000 sessions, 12 of them running in 3 windows. It says what is worse by more than a tenth: start, memory, processor time at rest and at work, keys, and every view after 200 openings. About 20 minutes; `--only rest` or another part takes about two for each version. A new view needs a line in `scripts/bench/features-views.js`.
- A script of the page gets its tag in `public/index.html`, with `defer` as all of them have. The editor (`codemirror-bundle.js`) has no tag: a page script that opens a file or a diff asks for it with `needEditor()` or `readWithEditor()` (`public/editor-load.js`).
- `node scripts/upgrade/run.js <folder of an older version>` goes from that version to this one and back on an invented data folder, and says what is lost or different. Not part of CI. How to make the folder stands at its top. `real.js` beside it does that with the data of a user of months, `due.js` with scheduled tasks.
- `node scripts/bench/clicks.js --against <folder>` times what the hands do all day in both versions: a key while 12 sessions print, another session, the quick switcher, the menu of a row, a folder with 300 sessions, the search, the grid with 24 cards, the first start. `--only grid` or another part takes about a minute for each version, `--profile <dir>` writes processor profiles.
- `node scripts/bench/stops.js` finds what stops the window: 20 sessions with full screens in three windows, half of them printing, and for each thing done daily the longest single stop of the page and of the main process, as fast as the computer is and slowed four times. `--app <folder>` measures another checkout, `--only grid,reload` some of the actions, `--profile <dir>` says which functions were at work in the longest stop, `--trace 1` how much of it was style, layout and painting. About three minutes for each speed.
- `node scripts/bench/huge.js` does everything the messages, the row and the details of a session can do with conversations of 200 MB, with a line of 20 MB, 40,000 messages, 500 agents, one that grows by a megabyte a second and others, each beside one of 1 MB. It says how long each took, the longest stop of the page and of the main process, and the memory. `--kinds small,big` picks some of them, `--app <folder>` measures another checkout, `--profile <dir>` says what was at work. About a minute for each kind.
- `node scripts/bench/slow-starts.js --app <dir> --app <dir>` makes each start of a program 700 ms slower, as a virus scanner on Windows does, and says how long the main thread of each checkout stood still: at a start of the app, at the tidy-up of the token store, at a question about a drive. `--ms 0` on Windows, where the starts are slow by themselves. The main process starts no program itself: it takes `spawn`, `fork` and `execFile` from `spawn-off-main.js`, and `test/starts-off-main.test.js` lists the exceptions.
- `node scripts/bench/reload-steps.js` says where the time of a reload and of a session that moves to another window goes: reading the terminals, sending them, the main process, filling the new ones, drawing. It also counts the lines that are lost. `--sessions 14 --lines 10000 --slow 1,4,8` are what it does by itself, `--app <folder>` measures another checkout.
- `node scripts/bench/after-a-crash.js` says how many lines of 14 full terminals are there again after their page crashed, whether their colors and breaks are the same, and how long it takes. `--how hang` lets the page stand still first, and `--how kill` ends the whole app, with "Keep sessions running" on. `--work 12` measures what the copies for that cost while sessions print. `--app <dir>` measures another checkout.
- `node scripts/bench/many.js` (Linux only) has 20 sessions that all work, with 40 agents, workflows and commits, in three windows, 14 of them on screen. It says what each process uses in a minute and how long keys, switches, the wheel, the quick switcher and a search take. `--app <folder>` measures another checkout: compare three runs of each, in turn. `--cores 1` gives it one processor. `--spread 15,2,3 --working 8` has 6 on screen and 8 at work, `--hands 0` touches nothing, and `--slow 3` gives the main thread of each process a third of a processor (as root, with the first version of control groups). `--cycles 100` instead opens and stops the twenty sessions a hundred times and says which lists grow.
- `node scripts/bench/whole-day.js` (Linux only, as root) has 20 sessions in three windows, 8 of them printing, and 1,000 old ones, each main thread held to a quarter of a processor. `--parts` picks what it measures: `hands` how long a key, another session, the menu of a row and the quick switcher take, with 95 and 99 of 100; `list` a draw of the sidebar; `asks` ten sessions that ask at the same moment; `rest` the processor time with nothing to do, shown and hidden; `day` the memory after each of two hours that go by in 40 seconds, and which lists grow. `--app <folder>` measures another checkout, `--runs 3` repeats, `--profile <dir>` and `--trace 1` say where the time goes. Compare 95 and 99 of 100, and nothing that differs by less than a tenth: so much two runs of one version differ.
- `node scripts/bench/day-start.js --against <folder>` measures the start, the first minute in which nothing is done, and ten presses of each kind, in both versions, with 3,000 sessions, 2,000 notes and 5 windows. `--data <file>` keeps the invented data for the next run; after a change of what the app keeps between two starts, add `--visit`.
- `npm run electron-dev` keeps its data in `~/.switchboard-dev`, apart from the installed app. It needs a Unix shell. Elsewhere, set `SWITCHBOARD_DATA_DIR` yourself.
- `SWITCHBOARD_HOT_RELOAD=1` reloads the app when a file changes. A change to `main.js` restarts the app and ends its sessions.

The table of keys in the README is made from `public/keyboard-keys.js` by `node scripts/readme-keys.js`.

## Project Structure

```
main.js            Electron main process
preload.js         Context bridge (IPC bindings)
db.js              SQLite session cache & metadata
*.js               Other main process modules: sessions, windows, Git, schedules, tasks, tokens
harnesses/         What is specific to the Claude CLI: launch flags, transcripts, notifications
workers/           Worker threads: transcripts, tokens, search, files, git, terminals
public/            Renderer (HTML/CSS/JS)
scripts/           Build & postinstall scripts, smoke check, development tools
test/              Unit tests
test-support/      Helpers for the tests
docs/              Guides and examples
build/             Icons, entitlements, screenshots
.github/workflows/ Tests, builds and releases
```

## Building

All build commands bundle CodeMirror and Mermaid first, then invoke electron-builder.

```bash
# Current platform
npm run build

# Platform-specific
npm run build:mac         # DMG + zip (arm64 + x64)
npm run build:mac:arm64   # the same, arm64 only
npm run build:win         # NSIS installer (x64 + arm64)
npm run build:linux       # AppImage + deb + pacman (architecture of this computer)
```

Output goes to `dist/`.

The app gets the files that `build.files` in `package.json` names, and no others. `test/package-files.test.js` fails when the code loads a file that is not among them.

### Building on Arch / Manjaro

The `deb` and `pacman` targets are built via the `fpm` binary bundled by
electron-builder, which links against `libcrypt.so.1`. Arch ships `libxcrypt`
without that legacy ABI, so install the compat shim once:

```bash
sudo pacman -S libxcrypt-compat
```

`AppImage` builds without it.

The pacman package is published as **`switchboard-doctly`** rather than
`switchboard` because the Arch `extra` repo already ships a package named
`switchboard` (elementary OS's Pantheon Control Center). Renaming avoids the
file-conflict that would block installation alongside it. The app itself is
still called Switchboard everywhere users see it — only the package identity
changes. Uninstall later with `sudo pacman -R switchboard-doctly`.

## Releasing

Releases are driven by git tags:

```bash
git tag v0.1.0
git push origin v0.1.0
```

The GitHub Actions workflow builds for all platforms and creates a draft release on GitHub. Publish the draft by hand. You can also release from your computer:

```bash
npm run release   # builds + uploads to GitHub Releases
```

Set `GH_TOKEN` in your environment (a GitHub personal access token with `repo` scope).

The installed app looks for updates in the GitHub Releases of the repository named under `build.publish` in `package.json`.

## Code Signing

For distribution, set these environment variables:

- **macOS**: `CSC_LINK` (p12 certificate) and `CSC_KEY_PASSWORD`, or sign via Keychain. For notarization: `APPLE_ID`, `APPLE_APP_SPECIFIC_PASSWORD` and `APPLE_TEAM_ID`
- **Windows**: `CSC_LINK` and `CSC_KEY_PASSWORD` for EV/OV code signing
- Set `CSC_IDENTITY_AUTO_DISCOVERY=false` to skip signing (CI artifact builds)

The macOS build uses custom entitlements (`build/entitlements.mac.plist`) to allow JIT and unsigned memory execution, required by native modules (node-pty, better-sqlite3).
