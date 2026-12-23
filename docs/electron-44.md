# Electron 44 upgrade: test report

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
| 43 File dialogs start in Downloads | Not affected. The one dialog, Browse, passes the configured, last-used or home folder. |
| 43 `showHiddenFiles` on Linux | Not used. |
| 42 macOS notifications need a signed app | Not used. |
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
- Packaged builds warn that `build/icon.png` is missing; it is not in the
  `files` list in `package.json`.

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
