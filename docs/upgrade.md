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

   The second line builds the editor for the pages, which git does not keep. For `integ/features`, which has more packages, run `npm ci` between the two.
4. Start it as always.

Use the same source folder as before. A second folder made with `git worktree` gets an empty data folder of its own, and looks as if everything were gone. `b5bfedf` did not do that.

**The first start reads all transcripts again.** The window opens as fast as always, and the list is empty until they are read: about 3 seconds for 4000 small sessions, longer with long ones. Names, stars and everything else are there all the time. Whole conversations are then read for the search in the background.

## Back to `b5bfedf`

Quit, `git checkout b5bfedf`, `npm run bundle:codemirror`, start. Nothing has to be undone in the data, and no packages have to be installed, also not after `integ/features`.

- **Let the first start of the new version finish before you go back**, until the list is full. Otherwise `b5bfedf` reads all transcripts itself. It then replaces a name you gave a session by the title typed with `/title` in it, if there is one. It has always done that when such a session goes on.
- Settings that only the new version has are kept, and do nothing. Saving the settings in `b5bfedf` keeps them too.
- When you come forward again, sessions that went on in `b5bfedf` make the new version read all transcripts once more.
- **Reopen last sessions** offers the ones from the last run of the new version. `b5bfedf` does not write down which sessions are open, so the first start after it has nothing newer to offer.

## What changes in the data

| Where | New in `integ/next` | What `b5bfedf` does with it |
| --- | --- | --- |
| `switchboard.db`, session list | columns `cwd` and `emptyPaths`, an index; made anew once | ignores them |
| `switchboard.db`, schedules | column `armedAt` | ignores it |
| `switchboard.db`, settings | open sessions, project order, terminal font, and others | keeps them |
| `search.db` | the text of all conversations | ignores it; it can be deleted, and is made again |
| `backups` | names, settings, projects and schedules, once a day, and before the session list is made anew | ignores it |
| `token-usage.db` | nothing | uses it |
| kept by the pages (muted sessions, panel sizes) | new keys, the old ones as they were | ignores the new ones |
| handoff limits, and sessions without handoffs | nothing | uses them |

`integ/features` adds the table `saved_prompts` and the folder `pasted-pictures` in `%APPDATA%\switchboard`. Both other versions leave them alone, so saved prompts are there again when you return to it.
