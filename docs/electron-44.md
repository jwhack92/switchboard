# Electron 44

Electron 41.0.3 to 44.5.1 (Chromium 146 to 152, Node 24.14 to 24.21) and better-sqlite3 12.8 to 13.0.3. What was found, what was done, and what still has to be seen on Windows. The first half is about `integ/features-after` of 23 December 2026, on Linux; [the report of 21 December](#the-report-of-21-december), on Windows with a much older version of the app, is below it.

## What was different, and what was done

| Found | Done |
| --- | --- |
| **43: a file dialog without a folder begins in Downloads**, and the system no longer remembers the last one. Import settings and import saved prompts, on all systems; also the exports of settings, saved prompts and a message history on Linux, where a name alone counts as Downloads. | `file-dialogs.js` remembers the folder of the last file, for all five, also over a restart. |
| **better-sqlite3 13 says it in other words when its program is missing**: the start showed a stack instead of "run npm install". | `missing-package.js` knows the new words. |
| 44: `clipboard.writeBuffer` is gone. Only the stand-in of the smoke check used it, to put files on the clipboard. | It uses `ClipboardItem` where there is one. |
| `scripts/upgrade/day.js` made the data of the older version with the Electron of this one. better-sqlite3 12 loads only in its own. | It takes the Electron of the older version. |
| better-sqlite3 13 has its programs in `prebuilds`, not in `build/Release`. | The test of the package asks for those of all systems. |

The app itself needs nothing of 44: the same source passes the first set of the smoke check on Electron 41.0.3 with better-sqlite3 12 too.

On Linux with 44.5.1 both sets of the smoke check pass, 42 and 455 checks, and the first one also with the app that `electron-builder --linux --dir` makes. The pictures of the first set are the same as with 41, but for times and ids.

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

With the real apps, `scripts/upgrade/`, from 41.0.3 to 44.5.1, back, and forward again:

- `run.js --only there,keys,back`: what is on screen, the database and the keys are as before in each direction.
- `day.js --only texts`: what the pages keep themselves (localStorage: texts not sent, sizes), there, back and there. Chromium 152 reads what 146 wrote, and the other way round.
- `day.js --only goon`: 20 sessions of an app with Electron 41 go on without it. The one with 44 takes them over with their text, 41 takes them back, and 44 again.
- `due.js` says FAIL for one line, "tells of nothing that was before it". It says the same from 41 to 41: it was written for `b5bfedf`, which keeps no list of runs.

## Installing

Tried on Linux with npm 11.16 and 12.2. npm 12 blocks the install script of node-pty and says so; `scripts/postinstall.js` builds it all the same. Older ones compile better-sqlite3, which needs the C++ tools. In a source folder: quit Switchboard first, since Windows does not replace a program that runs, then `npm install`.

## To see on Windows

In a source folder of this version. Each line: what to do, and what should come.

1. `npm -v`: 11.16 or later. Quit Switchboard, `npm install`: it ends without an error. `node_modules\electron\dist\version` says 44.5.1.
2. `npm test`, `npm run smoke`, `npm run smoke -- --second`: nothing fails.
3. `npm run try`: this version beside the one in use, on a copy of its data. The list, names, pins and groups are the same.
4. In a session type, delete, paste text with `Ctrl+V`, copy with `Ctrl+C`. Letters, box lines and symbols look as in the other window, at 125, 150 and 200 percent. Drag the window from one screen to another with a different scaling: the text gets sharp, and no line is lost.
5. Copy a picture (`Win+Shift+S`) and paste it into a session; copy two files in the Explorer and paste them. The picture is there, and the two paths.
6. Copy from a terminal while a clipboard manager or a remote desktop is open: the text arrives, or the note says that it did not.
7. Settings, Export to a file, choose a folder other than Downloads. Import from a file: the dialog opens in that folder. Cancel, quit, start, Import again: the same folder.
8. The + for a project, Browse: it opens where the last project was chosen. Escape, then type into the search: the letters arrive.
9. Settings, Try a notification, **Show an example**: it appears, and a click on it brings the app to the front.
10. Minimize a window while its session prints for a minute, and bring it back: the last lines are there at once, with no gap.
11. Let the computer sleep for some minutes while a session rests, and wake it: typing works, and the plan usage is new within a minute.
12. In the message of a commit type `teh`: the red line is there, and it goes with the right word.
13. Drag a session out of its window, and into another one: the picture at the pointer has no black corners.
14. With **Keep sessions running when Switchboard closes** on: in the version with Electron 41 start a session and quit. Start this one: the session goes on with its text. Task Manager shows `switchboard-terminals.exe`. Then the same back.
15. Press and release `Alt`, twice: the menu of the window opens and closes, and the terminal has the keyboard again.
16. Installers: `npx electron-builder --win --dir`, delete `resources\app-update.yml` in `dist\win-unpacked`, then `npm run smoke -- --program dist\win-unpacked\Switchboard.exe`: nothing fails.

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
