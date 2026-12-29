# Changing the version, and going back

For a Switchboard that runs from a source folder. It was tried from `b5bfedf` to `integ/next`, to `integ/features`, and back, with one data folder that all of them used in turn.

## A new version at each start

`npm start` looks for a released version, installs it and then opens the app. So does the icon on the taskbar that `scripts/build-launcher.ps1` makes on Windows. On the branch `main` that is `origin/main`, on every other branch `origin/integ/features`. It waits at most 8 seconds for the network. The status bar says what happened. **Restart** in the app starts the version that is there.

The version that is there starts, and nothing is changed, when

- Switchboard runs already (one window that is still open is enough), or there is no network and nothing new was fetched before,
- the folder is a worktree made with `git worktree`, or no branch is checked out,
- the branch has commits of its own,
- a file of Switchboard was changed here, if only in the ends of its lines, or a file of yours has the name of a new one,
- the new version needs other packages. The status bar then has the lines to run.

The status bar says the last two. A missing network and commits of its own are only said in the terminal, after `npm start`.

An update that breaks off, on a full disk for one, is put back. `Ctrl+C` does not break it off: Git goes on to the end. After a power cut the next start puts the files back; if it cannot, run `git restore --staged --worktree .` in the folder.

The icon opens the app also when the look for a new version hangs, after 45 seconds. Only while files are being replaced it waits up to 5 minutes. An icon made before it could install versions gets that by itself: once this version has run for 20 seconds, the app makes `scripts/Switchboard.exe` anew, and again whenever its source changes. The log says so. Shortcuts and a pinned icon stay as they are.

**To turn it off:** **Install a new version at each start** in **Global settings**. If the app does not open, write `{ "on": false }` into the file `update-at-start.json` in the folder `.switchboard` in your home folder.

**To go back to an older version and stay there:** quit, `git checkout <commit>`, `npm start`. Only without a branch nothing is installed: a branch made for the older version gets the new one too. When other packages belong to it, run `npm install` between the two. `git checkout <branch>` goes back to the branch, and the next start installs what is new.

## A look at it first

`npm run try` in a worktree of the new version starts it beside the Switchboard you use, on a copy of your data in `.switchboard-try` in your home folder. `npm ci` has to be run there once. Its scheduled tasks are off, it reopens nothing, pinned sessions are not copied, and the key that works everywhere and the icon beside the clock stay with the one you use. The transcripts are the real ones: a session you go on with there goes on for good. `npm run try -- --new` starts again with a fresh copy; quit the one you tried first. While both run, only one starts scheduled tasks, and **Stop scheduled tasks** is for both. When you are done, delete the folder.

## To another version

1. Quit Switchboard.
2. If you want a copy: copy the folder `.switchboard` in your home folder while it is closed. No step below needs it.
3. In the source folder:

   ```
   git checkout <version>
   npm run bundle:codemirror
   ```

   The second line builds the editor for the pages, which git does not keep. `integ/next` and `integ/features` also do that by themselves at the start; `b5bfedf` does not. For `integ/features`, which has more packages, run `npm ci` between the two.
4. Start it as always.

Use the same source folder as before. A second folder made with `git worktree` gets an empty data folder of its own, and looks as if everything were gone. `b5bfedf` did not do that.

**The first start reads all transcripts again**, in the background. The window opens as fast as always, with the sessions in it. Until the reading is done (a second for 4000 small sessions, about a minute for 40 GB of transcripts) a session can still be listed under another project with nearly the same folder name, "my app" and "my-app". If you quit before that, the next start does it. Whole conversations are then read for the search.

What looks different then, and why:

- Two projects whose folder names are nearly the same are two groups. `b5bfedf` listed both under one of them.
- In the Projects tab a project shows the sessions you put into it. `b5bfedf` kept that choice and did not show them. The projects are sorted by the last work in them, so their order changes too.
- A search leaves out sessions of projects you removed from the list.

**If the disk is full, or the database is read-only or in use by another program**, Switchboard says so and starts by itself once that is over. If it is stopped in the middle, start it again. Nothing is lost in either case.

## From `4184f0d5` to `integ/features-next`, and back

`4184f0d5` is `integ/features` of 22 December. This way was tried with 3,000 sessions, 60 projects, 20 sessions open in three windows and 800,000 answers in the token numbers: there, back and there again. So was the way from `3671ec12` (`integ/features` of 23 December), and the one from `4184f0d5` over `3671ec12`. You can go straight to the newest one: nothing is different when you stop between.

1. Quit Switchboard. Sessions can go on over the change, when **Keep sessions running when Switchboard closes** is on.
2. In the source folder: `git merge --ff-only origin/integ/features-next`, then `npm start`. No package is different between the two, so `npm install` is not needed this time. When a package is missing, the new version names it and says what to run.

Everything is as it was: names, labels, colors, pins, groups, sessions put aside or archived, saved prompts, next messages, start sets, keys, settings, projects, scheduled tasks, copies of sessions and token numbers. It asks whether to reopen the last sessions, as always. What is at another place now, or has another name, is in **Help**, **Where is it now?**. A list of next messages is paused then, as after every start. A scheduled task that was missed meanwhile, and makes up for missed runs, runs once.

**The first start** shows the list up to a second and a half later than usual, once: 2 seconds and not 1.4 here. From `4184f0d5` it then works for about three seconds in the background, some 13 seconds after the start. The dot at **Help** says that there is something new to read.

**Copies of sessions** have a limit (2 GB, if you never changed it). `4184f0d5` made no new ones when it was reached. The new version deletes the oldest ones for newer ones, but never one of a pinned or open session, or the last one of its session. If your copies are at the limit, the first start deletes none: the status bar says that the next start will, and **Settings** beside it leads to the limit. `3671ec12` does so already.

**Two files get smaller by themselves**, and you need not wait for it:

- `token-usage.db`, about ten seconds after the first start, in the background: 448 MB became 283 MB in some seconds. If you close the app during that, the next start does it, three times at most, then a month later.
- `switchboard.db`, at the first two times you close the app: 26 MB became 6 MB, in less than a tenth of a second each.

Meanwhile this needs free room: beside `token-usage.db` and in the folder for temporary files about as much as that file will have at the end, 290 MB each here. Without the room the file stays as it is and is tried again a month later. Nothing is said about that in the window, only in the log. A full disk, or an app that is killed at any moment of it, loses nothing.

**Back:** quit, `git checkout 4184f0d5`, `npm start`. It starts as always, says nothing, and has all of the above. Sessions that go on without the app are found by it too. What is different:

- The list is there at once. The search has the conversations, too.
- Both files grow again: `4184f0d5` keeps what the new version left out. Coming forward makes them smaller only when a month has passed since the last time.
- Copies of sessions that the new version has deleted for the limit are not made again there while there is no room.
- Which window had the keyboard is not noted there: the next start gives it to the first one.
- Your knowledge folders are kept, and not shown. Saving the settings there leaves them alone.
- If you move or rename a folder with sessions while you use `4184f0d5`, its earlier token numbers stay under the old name. The sums are right. The new version puts them right the next time it makes that file smaller.

**Forward again:** the same steps. What you did in `4184f0d5` is there.

`integ/features-after` was tried in the same way from `4184f0d5`, with the same result.

## From `912ecf4c` to `integ/features-after`, and back

`912ecf4c` is `integ/features` of 23 December. The steps are those above, and no package is different here either. It was tried with 3,000 sessions, there, back and there again. Nothing was lost or changed either way, and the first start asks for nothing but whether to reopen the last sessions. The list is there as fast as before, the app is as busy after the start as before, and no file is made anew. The dot at **Help** says that there is something new to read.

- You can start the new version while the old one still closes, also twice: one app comes up, with all sessions to reopen. If it is ended while it reopens them, the next start offers all of them again, and says that the app did not close normally.
- With no room at all on the disk it waits for room. Nothing is lost.
- **Back**, `912ecf4c` does not show texts you typed and did not send in the new version. They are kept, and are there again when you come forward, for 90 days. The message of a commit is there in both.
- While you use `912ecf4c`, how the limits of your plan rise is not written down. What used a limit has a gap there.

## To a version with Electron 44, and back

1. Quit Switchboard, also a second one from the same folder: Windows does not replace a program that runs. Sessions can go on over the change, when **Keep sessions running when Switchboard closes** is on.
2. `git checkout <version>`.
3. `npm install`, when `npm -v` says 11.16 or later. With an older npm `npx -y npm@11.21.3 install`: that uses a newer one for this once.
4. `npm start`. This time the install fetches Electron and the database program anew, about 120 MB.

Nothing in the data is different. It was tried on Linux and on Windows 11, from Electron 41 to 44, back, and there again: names, settings, texts not sent and sessions that went on without the app were all there. **Back** is the same steps. A Mac needs macOS 13. What changed, and what to look at on Windows, is in [Electron 44](electron-44.md).

## The first day with `integ/features`

Names, pins, archived sessions, projects, scheduled tasks and all settings are as they were. Nothing you had turned off is on. New things to know:

- **The list**: sessions that do not run are behind the line **Older** at its end. Running and pinned ones, and those that need you, stand under their folder.
- **`Ctrl+Left` and `Ctrl+Right` in a terminal** go word by word. `b5bfedf` went to the previous and next session; `Ctrl+Up` and `Ctrl+Down` still do.
- **`Ctrl+C` with selected text** copies it and takes the selection away. Pressed a second time it interrupts the program.
- **`Shift+F10` in a terminal** opens a menu and no longer goes to the program. A right-click opens it too.
- **Quitting** asks first when a session still works or a text is not saved, and the next start offers to reopen the last sessions. Both can be turned off in the settings, and so can the count on the taskbar button. Notifications are off until you turn them on.
- **Colors**: if you never chose a terminal theme, it is now **Switchboard Neutral**. **Switchboard** is still in the list.
- Runs of `claude -p` are not listed. The View menu shows them. Those you pinned, named or put into a project stay in the list.

**Help** in the status bar (`F1`) has everything that is new, and all keys.

## Back to `b5bfedf`

If **Keep sessions running when Switchboard closes** is on, quit with **Close and stop them** first. An older version does not know of sessions that went on, and they would work unseen until the new version starts again.

Quit, `git checkout b5bfedf`, `npm run bundle:codemirror`, start. Nothing has to be undone in the data, and no packages have to be installed, also not after `integ/features`.

- Settings that only the new version has are kept, and do nothing. Saving the settings in `b5bfedf` keeps them too.
- The first start of `b5bfedf` reads all transcripts once, and the list of sessions is empty until then. It fills its search index again that way, because the new version keeps the texts of sessions elsewhere.
- When you come forward again, sessions that went on in `b5bfedf` make the new version read all transcripts once more, in the same way.
- `b5bfedf` replaces a name you gave a session by the title typed with `/title` in it, whenever that session goes on. The new version does not, but it cannot bring the name back.
- **Reopen last sessions** offers the ones from the last run of the new version. `b5bfedf` does not write down which sessions are open, so the first start after it has nothing newer to offer. If the setting is **Automatically**, these are opened without a question: set it to **Ask** before you go back.
- A scheduled task that makes up for missed runs, and that you turned on or gave another time in `b5bfedf`, can run once right after the next start. `b5bfedf` itself does that too.
- `b5bfedf` does not know the terminal theme **Switchboard Light** of `integ/features`, and shows **Switchboard** instead. Saving the settings there replaces it for good: choose it again when you come forward.
- A session you set aside until later is in the list as always. If you archive it there, it is no longer set aside when you come forward.

## What changes in the data

| Where | New in `integ/next` | What `b5bfedf` does with it |
| --- | --- | --- |
| `switchboard.db`, session list | columns `cwd` and `emptyPaths`, an index; the sessions are read again once | ignores them |
| `switchboard.db`, schedules | column `armedAt` | ignores it |
| `switchboard.db`, settings | open sessions, project order, terminal font, and others | keeps them |
| `switchboard.db`, search index | the titles of sessions without their texts, under another name | finds no session in it and fills it again; the new version takes these rows over |
| `token-usage.db` | two indexes and repeated entries are gone | makes the indexes again, and goes on with the numbers |
| `search.db` | the text of all conversations | ignores it; it can be deleted, and is made again |
| `backups` | names, settings, projects and schedules, once a day, and at the first start | ignores it |
| kept by the pages (muted sessions, panel sizes) | new keys, the old ones as they were | ignores the new ones |
| handoff limits, and sessions without handoffs | nothing | uses them |

`integ/features` adds the tables `saved_prompts`, `schedule_runs`, `schedule_watch`, `bookmarks`, `kept_sessions`, `session_links` (which session goes on from which), `limit_readings` in `token-usage.db` (how the limits of the plan rose) and `note_reads` (what was read of the notes in knowledge folders), the columns `scripted`, `pulls`, `forkedFrom` and `cloud` in the session list, the columns `labels`, `keepCopy`, `startOptions` and `color` for a session, the folder `kept-sessions` beside the database (the copies of pinned sessions), and the folders `pasted-pictures`, `compiled` (the program as the computer runs it; it can be deleted and is made again) and, for sessions that go on over a quit, `terminals` in `%APPDATA%\switchboard`. Both other versions leave them alone, so saved prompts and the last runs of the scheduled tasks are there again when you return to it. Its first start reads all transcripts once more, also after `integ/next`. The older versions list runs of `claude -p` among the sessions, as they always did.

`scripts/upgrade/run.js` tries all of this with the real apps, `scripts/upgrade/real.js` with 3,000 sessions, 60 projects, 20 scheduled tasks and 5 windows, `scripts/upgrade/due.js` that no scheduled task runs twice, and `scripts/upgrade/day.js` the way from a version of the last days with the data of a whole day; its parts `texts`, `atonce`, `full`, `time`, `moments`, `onalone` and `copies` change the version as a user does, with texts that were not sent, while the old one still closes, on a full disk, killed at ten moments of the first start, and with sessions that go on. `--by` puts another version between the two. How to start them stands at their top.
