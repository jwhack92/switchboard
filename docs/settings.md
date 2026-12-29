# Settings, keys and another computer

## Find a setting

The gear above the session list opens **Global settings** and closes them again. `Ctrl+F` or `/` goes to the filter, which knows other names too: **zoom** finds **Text size**. The names of the groups lead to them. `Esc` empties the filter, then closes the page. The settings needed most come first in each group, the rare ones are behind **More** there; the filter finds those too.

There is no Save. A switch or a list is saved when you change it, a field when you press `Enter` or leave it, also with `Esc`, by a click on something else or when the window closes. A look into another program saves nothing yet. What deletes copies of sessions or lets Claude work without asking is a question first. **Undo** beside **Saved** takes the last change back. What cannot be saved, a number that is too large for one, is said at its field and stays there until you correct it. Most changes count at once, in every window; what counts for new sessions only says so.

A setting that differs from its default says so, and **Reset** puts it back. **Folder settings…**, under **More** in the menu of a folder, show the global value until you change it there; what is **Set for this folder** says so, and **Reset** gives it the global value again.

## Light or dark, and the text

**Look** in **Global settings** is **Dark**, **Light** or **As the system says**. It changes all windows at once. Terminals with the theme **Switchboard Neutral** go along; any other **Terminal theme** stays as it is. **Terminal font**, its size and **Terminal line height** (1 to 1.6) are in the same group.

[Changing the colors](customizing-colors.md), in French, is about colors the settings do not offer.

## Keys

You can change the keys that work everywhere in the app: **Keys of the app** in **Global settings**. Click a row and press the new key; **Default** and **None** stand beside it.

A key that another action, the terminal or the system needs is refused, with the name of who has it. One that Claude Code or an editor uses is only taken after a warning. A change works at once in every window, and Help, menus and tooltips show it. The [table of keys](../README.md#keyboard) has them as they are at first.

## Help

**Help** in the status bar, or `F1` outside a terminal, lists what is new, what else there is, and all keys, with one search over all of it. Type a word for what you want, such as `queue` or `dark`. **Show me** opens the place an entry is about. **Where is it now?** there lists what was elsewhere, or had another name, in the version of 22 December 2026, the most used first. The old names lead to it from the quick switcher too, and the search in the settings says it when no setting has the name. A dot at the button means that an update brought entries you have not seen. It is there at the first start too.

`Ctrl+Shift+H` opens Help at the keys, from a terminal too. So does **All keys** in **Global settings**, and **Keyboard shortcuts** in the quick switcher.

## Where each session stands

With **Write where each session stands** a small Claude model writes a few words for the card of each session: what is reached, what goes on now and what comes next. It is on at first. A text is written when a turn has ended, at once when you began it, 20 seconds after you sent something, and every 10 minutes while the session works, one at a time and at most 60 an hour. Only sessions with a card on screen get one, and nothing is written while a usage limit is reached. **Descriptions by Haiku** in the **View** menu above the list is the same setting, and has beside it what the texts cost today.

For that the title and the last messages of the session go to Claude, without what looks like a password or a token. The run has no tools, sees no files and leaves no conversation behind. What Switchboard itself used is counted, for these texts, for questions to the notes and for answers made short to be read aloud: numbers only, for 90 days.

A session is compacted before its window is full. Where is taken from its last compaction or from `/autocompact`, else from another session with the same model, else from the settings of Claude Code.

## Keep the computer awake

**Keep the computer awake while a session works** in **Global settings** is off at first. With it the computer does not go to sleep by itself until a minute after the last session has stopped or waits for you, and the status bar says **Kept awake**. The screen still turns off. It uses more battery.

## Texts about where each session stands

**Write where each session stands** in **Global settings** is on at first: Claude Haiku writes two or three lines for the [cards](finding-sessions.md#the-active-sessions-on-top) of the sessions you work with. Below it stands what that used today and in the last 7 days, at list price, and the **View** menu above the list says the cost of today; with a plan it is a part of your usage and not money. **Model that writes where a session stands** offers Sonnet too, which costs more. **Stats**, **Tokens** has a table of all that Switchboard started Claude for by itself.

## Another computer

### Export

**Export to a file** in **Global settings** writes what you choose into one JSON file that you can read: settings, looks, keys, saved prompts, groups of folders, stars, colors and order, folder settings and scheduled tasks.

The dialog names what stays out. Whatever looks like a password or a token is never in it, nor are the values of environment variables, sessions, transcripts or start sets. It also says when the paths of your folders are in it.

### Import

**Import from a file** in **Global settings** shows what is new or different before anything is changed, with a tick for each. It adds and changes, and deletes nothing.

- Folders often have another path on the other computer: a table shows where each one is here, with a guess that you can correct. What has no folder here is left out and named.
- A setting that takes away a protection, such as skipped permissions or a command before each session, says so and is not ticked at first.
- Scheduled tasks are switched off until you turn them on.
- **Undo the last import** in **Global settings** puts back what was there, also after a restart; what you changed since stays.

## Updates

The installed app looks for a new version shortly after launch and every 4 hours, and downloads it in the background. The status bar says when it is ready: **Restart** installs it now, **Later** at the next quit. **Check for updates** in **Global settings** checks at once. A copy that runs from a source folder does not look for updates while it runs, but when it is started, with `npm start` or the icon on the taskbar.

When the program is replaced in another way while it runs (a package manager, a `git pull` in the source folder), one window says so and offers a restart. The title of the windows names the folder when the app runs from source or when a second installed copy is known. **Global settings** always says which copy is running.

**In a source folder**, `npm start` and the icon on the taskbar look for a released version before the app opens, install it, and say so in the status bar. When a changed file or other packages are in the way, the version that is there starts, and the status bar says why. **Install a new version at each start** in **Global settings** turns that off. It belongs to this computer and is not exported. [Changing the version, and going back](upgrade.md) says which version it takes and what stops it.

## How large the data gets

**Global settings**, **Updates and data**, names the data folder under **More**, with its size, its largest parts and what the app did last to make it smaller. That happens by itself, at most once a month. The token numbers are made smaller at a start, in a process of their own; new numbers wait until it is done. The list of sessions is made smaller when you quit, in two parts, one at each of two quits: with 6,000 sessions each took less than a second on a fast disk, and the first about two when the file was not in memory. On a slow disk it can be several seconds. No session, name, setting or number goes with it. Token numbers from before a rebuild are kept too, as `token-usage.db.before-rebuild-…`: the app does not read that file. Delete it only if you do not need the numbers of conversations that are no longer on disk.

## When something goes wrong: the log

**Global settings**, **Updates and data**, says under **More** how large the log is, up to 8 MB, and shows its file. **Write more detail until the app closes** holds at once in every window and is off again after a restart: use it before you repeat a fault.

The log has the names of files, folders and scheduled tasks in it, and not what you type or what a session prints. Only a scheduled run that failed without a window leaves its last words there.
