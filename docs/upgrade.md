# Changing the version, and going back

For a Switchboard that runs from a source folder. It was tried from `b5bfedf` to `integ/next`, to `integ/features`, and back, with one data folder that all of them used in turn.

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
- In the Projects tab a project shows the sessions you put into it. `b5bfedf` kept that choice and did not show them.
- A search leaves out sessions of projects you removed from the list.

**If the disk is full, or the database is read-only or in use by another program**, Switchboard says so and starts by itself once that is over. If it is stopped in the middle, start it again. Nothing is lost in either case.

## Back to `b5bfedf`

Quit, `git checkout b5bfedf`, `npm run bundle:codemirror`, start. Nothing has to be undone in the data, and no packages have to be installed, also not after `integ/features`.

- Settings that only the new version has are kept, and do nothing. Saving the settings in `b5bfedf` keeps them too.
- When you come forward again, sessions that went on in `b5bfedf` make the new version read all transcripts once more, in the same way.
- `b5bfedf` replaces a name you gave a session by the title typed with `/title` in it, whenever that session goes on. The new version does not, but it cannot bring the name back.
- **Reopen last sessions** offers the ones from the last run of the new version. `b5bfedf` does not write down which sessions are open, so the first start after it has nothing newer to offer. If the setting is **Automatically**, these are opened without a question: set it to **Ask** before you go back.
- A scheduled task that makes up for missed runs, and that you turned on or gave another time in `b5bfedf`, can run once right after the next start. `b5bfedf` itself does that too.
- `b5bfedf` does not know the terminal theme **Switchboard Light** of `integ/features`. Saving the settings there replaces it.

## What changes in the data

| Where | New in `integ/next` | What `b5bfedf` does with it |
| --- | --- | --- |
| `switchboard.db`, session list | columns `cwd` and `emptyPaths`, an index; the sessions are read again once | ignores them |
| `switchboard.db`, schedules | column `armedAt` | ignores it |
| `switchboard.db`, settings | open sessions, project order, terminal font, and others | keeps them |
| `search.db` | the text of all conversations | ignores it; it can be deleted, and is made again |
| `backups` | names, settings, projects and schedules, once a day, and at the first start | ignores it |
| `token-usage.db` | nothing | uses it |
| kept by the pages (muted sessions, panel sizes) | new keys, the old ones as they were | ignores the new ones |
| handoff limits, and sessions without handoffs | nothing | uses them |

`integ/features` adds the tables `saved_prompts`, `schedule_runs`, `schedule_watch`, `bookmarks`, `kept_sessions` and `session_links` (which session goes on from which), the columns `scripted`, `pulls` and `forkedFrom` in the session list, the columns `labels` and `keepCopy` for a session, the folder `kept-sessions` beside the database (the copies of pinned sessions), and the folder `pasted-pictures` in `%APPDATA%\switchboard`. Both other versions leave them alone, so saved prompts and the last runs of the scheduled tasks are there again when you return to it.
