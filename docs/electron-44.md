# Electron 44

Electron 41.0.3 to 44.5.1 (Chromium 146 to 152, Node 24.14 to 24.21) and better-sqlite3 12.8 to 13.0.3. What was found, what was done, and what still has to be seen on Windows. The first half is about the version of 24 December 2026 (`integ/features-later`, 69d4806a: the active sessions stand on top as cards), on Linux. This change is that version and nothing else. [The report of 21 December](#the-report-of-21-december), on Windows with a much older version of the app, is below it.

## To get it on Windows

In the source folder you use. A second one made with `git worktree` has an empty data folder of its own.

1. `node -v` says 22.12 or later. `npm -v` says 11.16 or later: then `npm install` does for step 4. An older npm can stay, step 4 fetches one for this once. The newest npm, 12.2, does not run on every Node.js that is new enough here: not on 24.14.
2. Quit Switchboard, also one started with `npm run try` from this folder: Windows does not replace a program that runs. With **Keep sessions running when Switchboard closes** on, sessions can go on over the change.
3. `git fetch origin`, then `git checkout <this version>`. Note the version you had, for the way back: `git rev-parse --short HEAD` says it before the checkout.
4. `npx -y npm@11.21.3 install`. It fetches Electron and the database program, about 120 MB. Without the C++ tools it prints errors of node-gyp about better-sqlite3. They do not matter when it ends with "added" or "changed ... packages".
5. `type node_modules\electron\dist\version` says 44.5.1.
6. `npm start`.

If step 4 is forgotten nothing breaks: this version also runs with the packages of the one before, on Electron 41. **Back**: the same steps with the version you noted. That one runs with the packages of this version too. Both were tried on Linux, with the first set of the smoke check.

Nothing in the data changes. After it, go through [To see on Windows](#to-see-on-windows).

## What was different, and what was done

| Found | Done |
| --- | --- |
| **43: a file dialog without a folder begins in Downloads**, and the system no longer remembers the last one. Import settings and import saved prompts, on all systems; also the exports of settings, saved prompts and a message history on Linux, where a name alone counts as Downloads. | `file-dialogs.js` remembers the folder of the last file, for all five, also over a restart. |
| **better-sqlite3 13 says it in other words when its program is missing**: the start showed a stack instead of "run npm install". | `missing-package.js` knows the new words. |
| 44: `clipboard.writeBuffer` is gone. Only the stand-in of the smoke check used it, to put files on the clipboard. | It uses `ClipboardItem` where there is one. |
| `scripts/upgrade/day.js` made the data of the older version with the Electron of this one. better-sqlite3 12 loads only in its own. | It takes the Electron of the older version. |
| better-sqlite3 13 has its programs in `prebuilds`, not in `build/Release`. | The test of the package asks for those of all systems. |
| node-abi 4.28.0, which `@electron/rebuild` has, does not know Electron 44: the build of the native modules stopped at "Could not detect abi". | The lock file has 4.36.0. |
| **The Node.js of 44 takes small buffers out of blocks of 64 KB, not 8 KB**, and one that is kept holds its whole block. Main keeps the lines of each terminal in small packed pieces for a page that crashes (`terminal-copy.js`, newer than the first try of this change). With twenty sessions that print, main grew by 5 MB a minute, for all of the 20 minutes that were measured; with 41 it did not. | Each piece has memory of its own size (`test/terminal-copy-room.test.js`). |
| The V8 of 44 sorts in another way when the comparison answers by chance. `test/search-exact.test.js` mixed its lists like that, asked other questions than before, and had too few of one kind. No answer of the search was wrong. | The test mixes them itself: the same questions with each Electron. |
| On Linux the number 42 is an open pipe in main with 44. A page that asks to run a scheduled task and names the number 42 as its file made main read from it, without an end. Only the check of all questions does that. | `schedule-ipc.js` refuses what is not a text. |

The app itself needs nothing of 44: the same source passes the first set of the smoke check on Electron 41.0.3 with better-sqlite3 12 too.

**The lock file** is that of the version before, with Electron 44.5.1, better-sqlite3 13.0.3 and what those two bring: `@electron/get` 5.1.0, its `env-paths`, `@electron-internal/extract-zip`, `undici`, a `node-addon-api`, and node-abi 4.36.0. 27 packages that only the older ones needed are gone. No other package has another version. js-yaml stays at 4.1.1: the 4.3.2 of 21 December (GHSA-5p4m-2wfm-xmqj) is no part of the change to Electron 44, and is still to be done.

## What the checks said

All on Linux, 24 December 2026. "Before" is `5b941543` with Electron 41.0.3.

| | With 44.5.1 | Before |
| --- | --- | --- |
| `npm test` | 9,124 of 9,185 pass, 60 are skipped, 1 fails: the one in `handoff-switch-wiring` that fails for root | 2 more tests fail in an export without git, else the same |
| `npm run smoke`, the first set | 42 of 42 | |
| the same with the app of `electron-builder --linux --dir` | 42 of 42 | |
| `npm run smoke -- --second` | 545 of 545 | 11 fail in the set that was tried, see below |
| `npm run smoke -- --active-top` | 9 of 9 | 9 of 9, the same pictures |
| `scripts/upgrade`, there and back | all but one line of `due.js` | that line fails from 41 to 41 too |

**The 11** failed with both Electrons, all because of one fault in `plan-use.js` that is no matter of Electron. 69d4806a repaired it.

**What came since the first try of this change** (300 commits) uses, but for the packed lines above, nothing that 42 to 44 changed: no new dialog, clipboard, worker, permission, switch or print. New calls of Electron are `showInactive()` and `moveTop()`, for the windows that open behind the one used last, and the `focus` event that notes which one that is. Linux has no window manager here, so what Windows makes of them is in the list below.

Both sets, the upgrade with `run.js`, `goon` and `onalone`, and `npm test` ran with the packed lines repaired; the built app and the other parts of `day.js` before that.

### On Windows

24 December 2026, with the version of that day this change stands on (`a862f3ec`).

| | With 44.5.1 |
| --- | --- |
| All checks of the app, on eight computers of GitHub (Windows Server 2025, which has the console of Windows 11) | 587 of 587 |
| The same some hours before, on an older base | all but one: after one start the list of sessions did not come within a minute. That set ran 128 times more, and it came each time. |
| `npm run smoke -- --second`, on a computer with Windows 11 | 535 of 538; the three fail for reasons that are not in Electron |
| `npm test`, there | 9,266 tests. Five failed while the computer was busy, and pass alone, with 44 and with 41. |
| Quits some seconds after the start, on Windows. With 41 the main process ended now and then with 0x80000003 (`PostQueuedCompletionStatus: (6) The handle is invalid`), after all was saved: 25 of 87 with a debugger that had just left, 2 of 174 without one. | 0 of 90, and 0 of 180 |
| `scripts/upgrade`, there and back: `run.js`, and `starts`, `goon`, `due`, `texts` of `day.js` | nothing is lost |

## The breaking changes against this code

Those that concern it. The others are in the table of 21 December.

| Change | Where | |
| --- | --- | --- |
| 44 `clipboard` answers with promises | `main.js` (`clipboard-write-text`, `readClipboard`), `clipboard-write.js`, `saved-prompts.js` (`values`) | All three wait for it, and work with 41 too. |
| 44 no `clipboard` in pages | `preload.js`, `answer-box-preload.js` | They ask main. Pages use the paste event. |
| 44 ANGLE is part of the program | `terminal-holder-place.js` (`RUNTIME`) | The copy that keeps terminals running never had those libraries. The list of what `electron.exe` 44.5.1 loads at its start is the one of 41.0.3; `ffmpeg.dll` comes later, and is copied. |
| 44 Unity support removed | `main.js` (`setBadge`), `taskbar.js` | `breaking-changes.md` says that `setBadgeCount` does nothing on Linux. The release notes and the source of 44.5.1 say otherwise: it goes to every dock that knows LauncherEntry. Left as it is. |
| 44 macOS 12 | the README, the update feed | See [Before a release](#before-a-release). |
| 43 dialogs begin in Downloads | `settings-carry.js`, `saved-prompts.js`, `history-export.js` | Repaired. The choice of a folder (`main.js`, `knowledge-ipc.js`) always names one. |
| 43 round corners of frameless windows on Linux | `answer-box.js`, `drag-proxy.js` | Left as they are, as on Windows and macOS. Not seen: the test screen has no window manager. |
| 43 `toBitmap()` | `from-anywhere.js`, `main.js` | Only `toPNG()` and `createFromBitmap()` are used. |
| 42 notifications on macOS need a signed app | `session-notify.js` (`failed`) | A refusal is logged, and the example in the settings says that the system refused it. |
| 42 Electron is fetched at the first use | `scripts/postinstall.js` | Fetched by `npm install`. |

Not in that list, and looked at: `console-message` (both forms are read), `powerMonitor`, `powerSaveBlocker`, `globalShortcut`, `Tray`, the scheme for previews, `setZoomFactor`, and spell checking, which only the message of a commit has. No change of 42 to 44 names them.

node-pty 1.1.0 is the same. It speaks N-API, so one build works in both.

## The data, there and back

With the real apps, `scripts/upgrade/`, both from an export, from `5b941543` with 41.0.3 to this version with 44.5.1, back, and forward again:

- `run.js`, all parts: what is on screen, the database and the keys are as before in each direction. The first start killed at ten moments, on a full disk and on one that cannot be written, loses nothing.
- `day.js --only texts`: what the pages keep themselves (localStorage: texts not sent, sizes), there, back and there. Chromium 152 reads what 146 wrote, and the other way round.
- `day.js --only goon`: 20 sessions of an app with Electron 41 go on without it. The one with 44 takes them over with their text, 41 takes them back, and 44 again. `onalone`: the same when they finish, ask, end or fail meanwhile.
- `day.js --only starts,killed,due,atonce`: reopened sessions, an older version that was killed, a missed task that runs once, and two copies started at once.
- `due.js` says FAIL for one line, "tells of nothing that was before it". It says the same from 41 to 41: it was written for `b5bfedf`, which keeps no list of runs.

## Speed

On Linux, 4 processors, no graphics card. The middle of the starts, and the lowest to the highest; 3,000 sessions in 60 folders.

| | 41.0.3 | 44.5.1 |
| --- | --- | --- |
| First row of the list, 5 starts | 820 ms (780 to 831) | 690 ms (662 to 714) |
| A session takes keys | 1270 ms (1224 to 1295) | 1122 ms (1105 to 1160) |
| First row, nothing in the memory of the system, 3 starts | 1267 ms (1235 to 1334) | 1095 ms (1061 to 1115) |
| All processes, nothing open | 681 MB (679 to 684) | 684 MB (683 to 688) |

Twenty terminals that print in three windows, one minute with somebody who types and clicks. The middle of three runs, each version in turn, and the lowest to the highest:

| | 41.0.3 | 44.5.1 |
| --- | --- | --- |
| A key until its letter | 31.8 ms (28.6 to 33.4) | 30.7 ms (29.6 to 32.5) |
| The next session, by key | 27.7 ms (26.9 to 32.0) | 24.1 ms (23.7 to 26.8) |
| A click on a row, to its session | 18.0 ms (15.1 to 21.5) | 13.5 ms (12.5 to 16.6) |
| Processor time of main, a minute | 9.7 s (7.5 to 10.7) | 8.3 s (8.1 to 9.2) |
| Processor time of the pages, a minute | 54.5 s (43.7 to 62.8) | 44.9 s (44.7 to 50.7) |

The ranges overlap: nothing is slower, and more than that cannot be said.

The same for ten minutes, then the memory after a clean-up. These runs went two at a time:

| | 41.0.3, 4 runs | 44.5.1 without the repair, 3 runs | 44.5.1, 3 runs |
| --- | --- | --- | --- |
| Main | 252 to 259 MB | 314 to 321 MB | 242 to 272 MB |
| All processes | 594 to 619 MB | 653 to 720 MB | 576 to 673 MB |

The process that draws has 31 or 88 MB with 44, one or the other, and 37 to 54 MB with 41. It does not go on growing. Here the processor draws; with a graphics card it is another matter, see the last line of the list for Windows.

## Installing

Tried on Linux with npm 11.16 and 12.2. npm 12 blocks the install script of node-pty and says so; `scripts/postinstall.js` builds it all the same. Older ones compile better-sqlite3, which needs the C++ tools. In a source folder: quit Switchboard first, since Windows does not replace a program that runs, then `npm install`.

## To see on Windows

In a source folder of this version. Each line: what to do, and what should come.

1. `npm -v`: 11.16 or later. Quit Switchboard, `npm install`: it ends with "added" or "changed ... packages". `node_modules\electron\dist\version` says 44.5.1.
2. `npm test`, `npm run smoke`, `npm run smoke -- --second`: nothing fails. If something does: does it fail in the version before, too?
3. A push of this version to the branch `check/windows` runs all checks of the app on GitHub, on the console of Windows 11. It was done, see [On Windows](#on-windows). `node scripts/upgrade/run.js <folder of the version before>` tries the way there and back; how to get that folder stands at its top.
4. `npm run try`: this version beside the one in use, on a copy of its data. The list, names, pins and groups are the same.
5. In a session type, delete, paste text with `Ctrl+V`, copy with `Ctrl+C`. Letters, box lines and symbols look as in the other window, at 125, 150 and 200 percent. Drag the window from one screen to another with a different scaling: the text gets sharp, and no line is lost.
6. Copy a picture (`Win+Shift+S`) and paste it into a session; copy two files in the Explorer and paste them. The picture is there, and the two paths.
7. Copy from a terminal while a clipboard manager or a remote desktop is open: the text arrives, or the note says that it did not.
8. Settings, Export to a file, choose a folder other than Downloads. Import from a file: the dialog opens in that folder. Cancel, quit, start, Import again: the same folder.
9. The + for a project, Browse: it opens where the last project was chosen. Escape, then type into the search: the letters arrive.
10. Settings, Try a notification, **Show an example**: it appears, and a click on it brings the app to the front.
11. Minimize a window while its session prints for a minute, and bring it back: the last lines are there at once, with no gap.
12. Let the computer sleep for some minutes while a session rests, and wake it: typing works, and the plan usage is new within a minute.
13. In the message of a commit type `teh`: the red line is there, and it goes with the right word.
14. Drag a session out of its window, and into another one: the picture at the pointer has no black corners.
15. With **Keep sessions running when Switchboard closes** on: in the version with Electron 41 start a session and quit. Start this one: the session goes on with its text. Task Manager shows `switchboard-terminals.exe`. Then the same back.
16. Press and release `Alt`, twice: the menu of the window opens and closes, and the terminal has the keyboard again.
17. Installers: `npx electron-builder --win --dir`, delete `resources\app-update.yml` in `dist\win-unpacked`, then `npm run smoke -- --program dist\win-unpacked\Switchboard.exe`: nothing fails.
18. Three windows on two screens, sessions in each, the keyboard in the second one. Quit, start, **Reopen**: the second window is in front and has the keyboard, no other one takes it, and each window is where it was. New since the first try, and only Windows has the rules for who may come to the front.
19. The cards on top of the list, with two, six and twelve sessions, at 125, 150 and 200 percent: no word is cut in the middle of a letter, and a card dragged with the mouse lands where it was dropped. In high contrast (`Left Alt+Left Shift+Print Screen`) the card on screen can be read.
20. The grid with twelve sessions, at 125 and 150 percent, with a graphics card: letters stand at the same place in a card that has just come into view and in one that was there, and no column is missing at the right edge.
21. Task Manager with 20 sessions after an hour: the memory of all `electron.exe` together is about what it was with 41. ANGLE is part of every process now, and Linux without a graphics card says little about the one that draws.

# The report of 21 December

Branch `chore/electron-44`, 2026-12-21. Electron 41 to 44.5.1 (Chromium 152,
Node 24.21), better-sqlite3 12 to 13.0.3. Checked on Windows 10 x64 (19045)
with Node 24.24 and npm 11.21; CI also ran the suite on Windows Server 2022 and
Ubuntu.

**Result: safe to merge, with the fixes on this branch.** No fault in the
running app was traced to Electron 44. The upgrade did break the install, CI
and one clipboard call; those are fixed. Two things to settle before a
*release*, not before the merge: macOS 12 users, and the release build, which
has not run on this branch (see "Before a release").

## What failed and was fixed

| Commit | Problem | Fix |
| --- | --- | --- |
| `3790d02` | Since Electron 42 `npm ci` no longer downloads the binary; it comes at the first `require('electron')`. The parallel test files raced to download into one folder: 13 failures on each CI leg (run 50953850377). `scripts/launcher.cs` starts `dist\electron.exe` directly and would not find it. | `scripts/postinstall.js` downloads it during the install. A failed download fails the install. |
| `c274fad` | better-sqlite3 13 has a `binding.gyp` and no install script, so `npm ci` compiled it and failed without Visual Studio. Version 12 installed on the same computer. | `allowScripts` in `package.json` tells npm not to compile it; it ships prebuilds. **Needs npm 11.16 or later**; an older npm ignores the field and still needs a C++ toolchain. |
| `3e96a60` | `clipboard.writeText` returns a promise in Electron 44. It was dropped, so a failed copy would be an unhandled rejection in the main process, and the fault notice's Copy button would say "Copied". Shown by unit test, not seen in the app. | The handler returns the promise. |
| `fbe1d77` | `build.yml` used Node 20. Electron 44 needs 22.12 or later, and better-sqlite3 13 crashes Node 20 when a database is opened. | Node 24, as in `test.yml`. |
| `3b8a38c`, `4d43236` | The README asked for Node 20+ and npm 10+. | 22.12+ and 11.16+. |
| `8e65d5c` | One Ubuntu CI run had 1 failure and the next had none. The first run did not name the test. Two tests with timing races were found and made to fail on a loaded computer: "a query worker that is killed is replaced" and "streaming output pays for one repaint". Either fits; which one CI hit is not known. Neither is a fault in the app, and no difference between Electron 41 and 44 was shown. | The order and the clock are now fixed in the tests. 33 of 33 rounds pass under full CPU load. |

8 tests are new. 7 of them fail without the fixes; the eighth guards behaviour
that did not change.

Also on the branch: `7edd553` updates js-yaml to 4.3.2 (GHSA-5p4m-2wfm-xmqj),
`42a5a09` makes CI name the tests that fail, and `48060ba` corrects a comment.

## 1. Test suite

| Run on this computer | Tests | Pass | Fail | Skipped |
| --- | --- | --- | --- | --- |
| Before any change, Electron binary already downloaded | 2178 | 2171 | 0 | 7 |
| Before any change, binary absent (install scripts skipped) | 2178 | 2061 | 110 | 7 |
| After the first fixes, `node_modules` deleted, plain `npm ci` | 2185 | 2178 | 0 | 7 |
| Final | 2186 | 2179 | 0 | 7 |

The first row is the expected result given for this job. The new one is **2186
tests, 0 fail**, with 7 skipped here and 8 on both CI legs. Three of the skips
here are for a missing Windows symlink privilege, so the number depends on the
account.

CI on `42a5a09` (run 50958587799): 2185 tests, 2177 pass, 0 fail, 8 skipped on
Windows and on Ubuntu, from a clean `npm ci`.

## 2. The running app

Started with `SWITCHBOARD_DATA_DIR` and `--user-data-dir` in new temporary
folders. The home, `APPDATA` and `LOCALAPPDATA` folders were temporary too,
because the app also uses paths under them. Typing, shortcuts, dialog answers
and the clicks on Stats and Settings were real input events. Opening windows,
terminals, dialogs and files, and moving sessions, were started through the
app's own functions.

"Both" means the same check gave the same result on Electron 41.0.3 with this
branch's source (`e8a41b0`).

| Check | 44.5.1 | Both |
| --- | --- | --- |
| Terminals open, take the keyboard, typed text reaches the shell | Pass | |
| Resize: terminal and PTY agree on the width, smaller and larger | Pass | Yes |
| Ctrl+C on a selection, OSC 52 copy, paste | Pass | Yes |
| Two windows; move a session to the other window; type in it there | Pass | |
| Tear off into a third window; closing that window keeps the session | Pass | |
| `scripts/e2e/tearoff.cdp.js` | Pass, every check | |
| File panel: image, PDF, HTML preview with its CSS and image, text file | Pass | PDF, HTML |
| In-page dialogs: Escape and click, then typing; Add Project | Pass | |
| Stats, Tokens: a synthetic session read from SQLite | Pass | |
| Stats, Activity: the tab opens; only its loading state was seen | Partly | |
| Settings: a value typed into the form and saved is stored | Pass | Yes |
| Quit with sessions open: closing the windows, `app.quit()` | Exit 0, under 1 s | Closing |
| Nothing left after quitting: no `electron.exe`, no shell | Pass | Yes |
| A rename and a star made on Electron 41 are read by 44 | Pass | |
| Output that arrives while a window is minimized shows on restore | Pass | Yes |
| Packaged build (`--win --dir`): starts, SQLite and terminals work, quits | Pass | |

Notes:

- With four copies of the app running at once on a loaded computer, processes
  took more than 15 s to disappear after the app had logged its exit, on
  Electron 41 and 44. One at a time it takes about 0.2 s (8 of 8).
- `taskkill` without `/F` does not end the app, on Electron 41 or 44.
- Opening a PDF on Electron 41 logs one pair of lines, "Electron
  sandboxed_renderer.bundle.js script failed to run" and "object null is not
  iterable". Electron 44 does not. The PDF draws on both.
- Electron 44.5.0 fixes typing that stops working after `alert()` or
  `confirm()` closes on Windows (electron #54461), the lead that
  `public/focus-watch.js` follows. Not reproduced here.

## 3. Breaking changes, 42 to 44

Read from `docs/breaking-changes.md` at tag v44.5.1, twice and independently.

| Change | In this code |
| --- | --- |
| **44** `clipboard` methods return promises | **Affected, fixed.** One use, `writeText` in `main.js`. |
| 44 `clipboard` removed from renderers | Not affected. Pages use IPC or `navigator.clipboard`. |
| 44 Node.js in workers made by subframes | Not affected. `nodeIntegration` is off; workers are Node `worker_threads`. |
| 44 Preloads in extension frames | Not affected. No extensions. |
| 44 `select-client-certificate`, `net.request` | Used only by electron-updater, which sets no `Sec-Fetch` headers. Not affected; no update was run. |
| **44** macOS 12 no longer supported | **Affects users.** See "Before a release". |
| 44 ANGLE linked statically | Not affected. Nothing refers to those libraries. |
| 44 Unity support removed | Not used. |
| 44 32-bit Windows and ARM Linux removed | Not affected. Only x64 and arm64 are built. |
| 44 `openAsHidden` login item fields | Not used. |
| 43 Rounded corners on Linux frameless windows | Only the drag ghost is frameless, and it is transparent. Not seen on Linux. |
| 43 Window Controls Overlay on Linux | Not used. |
| 43 `NativeImage.toBitmap()` colour space | Not used. Captures use `toPNG()`. |
| 43 `chrome.scripting` CSS | Not used. |
| 43 File dialogs start in Downloads | Not affected then: Browse, the one dialog, names a folder. See above for the later ones. |
| 43 `showHiddenFiles` on Linux | Not used. |
| 42 macOS notifications need a signed app | Not used then. See above. |
| 42 Offscreen rendering scale | Not used. |
| **42** `electron` no longer downloads in `postinstall` | **Affected, fixed.** `ELECTRON_SKIP_BINARY_DOWNLOAD` no longer has any effect. |
| 42 `clearStorageData` quotas, `createFromNamedImage` | Not used. |
| better-sqlite3 13 | Not affected: the calls we use are unchanged. Do not go below 13.0.2, which fixes a crash when a worker is terminated. |
| Node 24.14 to 24.21 | Nothing found that touches the modules we use. |

## Before a release

- **macOS 12.** Electron 44 needs macOS 13. The app downloads updates by itself
  and installs them on quit, and nothing in the update feed stops a macOS 12
  computer from getting this version. From source only, not tried on a Mac.
  `latest-mac.yml` would need `minimumSystemVersion: 22.0.0` (the Darwin
  version of macOS 13); the README should name macOS 13 too.
- **`build.yml` has not run on this branch.** It runs for tags and for pull
  requests to `main`. The local package skipped the native rebuild and the
  signing step, so the real installers for all three systems are untested.

## Not caused by the upgrade, not changed

- PDF and HTML previews fill only a small box (303 by 153 pixels in a 449 by
  741 panel), on Electron 41 too. `style.css` has no rule for
  `.viewer-panel-frame` or `.viewer-panel-media`.
- Four copy actions ignore a failed copy (`terminal-manager.js`, twice in
  `file-actions.js`, `projects-view.js`): the user sees nothing.

Smaller effects of the upgrade, also left as they are: each installer carries
the better-sqlite3 binary for all eight platforms (about 17 MB instead of 2),
and without a C++ toolchain `npm ci` still prints a node-gyp error from
`electron-builder install-app-deps`, which is harmless.

## Not checked

- macOS, and the app itself on Linux.
- An auto-update from an older version.
- A logged-in Claude session. The terminals were plain shells.
- Dragging a session between windows with the mouse. The moves used the same
  call the drop makes.
- The native Browse and Move to Recycle Bin dialogs.
