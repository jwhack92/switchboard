# Finding and sorting sessions

## The active sessions on top

The sessions you work with stand on top of the list: those that run, need you, failed or are set aside, and those that finished and that you have not looked at. Pinned ones that do not run are right below them. Everything else is behind one line, **All other sessions**.

Two buttons beside the search switch between two views, and `Ctrl+Shift+F` does it too: from anywhere it leads to the search box in All, and from there back to Active and to the session on screen. Each window has its own view. Which one you use is kept, also after a restart.

- **Active** gives the whole height to the sessions on top. Those of one project stand together in one box, under the header of the project. Each has a card with a frame of its own there: the name and the state, where it stands, what it does now and what comes next, its workflows, and how full its context is.
- **All** makes each of them one line, under a line for its project, and has the folders with all other sessions below. A click on **All other sessions** does the same, and on it again goes back. The folders have a **+** for a new session, and the **+** above the list starts one in any folder.
- **A search** shows All while it is on, whichever view you use, and so do the filters of the View menu, but not one turned round to "all but those", which only leaves some out. What it finds stands under the sessions on top; when something it found is on top, the line says so. `Esc` in the search box brings your view back. **Active** takes the search and the filters back too.

About the cards:

- The header of a box has the color of the project, its name, the number of its sessions from two on, **+** for a new session there, and **⋯** with all that the menu of its folder has; a right-click on the header opens that too. A click on the name opens the [page of the project](projects.md#the-page-of-a-project). A project gets its color with its first card and keeps it; in All a small square of that color stands before the name. A ninth project takes the color of the one whose last card is longest ago. **Project color**, under **More** in the menu of a card, sets it yourself.
- A card has the state beside its name, with its time, as `Working 3m` or `Idle 2h`, and **Stop** and **⋯** when you point at it. **Archive** is in that menu, and on the card of a session that does not run. A worktree stands under the header of its repository, with its name at the foot of its card, or behind the name of the session where each has one line; so does the branch when two cards of one project are on different ones. The card on screen has a light frame.
- **Where it stands**, **Now** and **Next** are written by Claude Haiku, after each turn and every 10 minutes while a session works, and only for sessions whose card can be seen. It gets your last messages and what Claude wrote last, with passwords and keys hidden, and uses a little of your plan. **Stats**, **Tokens** says what everything cost that Switchboard starts Claude for.
- **Now** is a blue tag with bright words, **Next** a gray one with quieter words, so that they are told apart from where it stands. When a session rests and cannot go on without you, for a decision, an answer or something only you can do, the tag is yellow and says **You**. Beside the gear stands how many these are, as `2 waiting for you`; a click on that opens the next one. When you have opened a session it does not count any more, and its step is a gray **Next** until something new waits for you. What you have answered goes from the card. Each takes up to three lines while the list has room.
- **Descriptions by Haiku** in the **View** menu above the list turns these texts off and on, in all windows, and says what they cost today, as in `$0.04 today`. The number goes on with each text. It is the same switch as **Write where each session stands** in **Global settings**, which has the last 7 days too; **Stats**, **Tokens** has 30 days. The cost is at list price: with a plan it is a part of your usage and not extra money.
- Without such a text the card says what Claude wrote last, in up to three lines, and below it what you typed, after "You:". While a session asks, it is the question.
- Each workflow has its name, how many of its agents are done and how many run, for how long it runs and what it used, as `571 done · 12 running · 3h36m · ↓ 55.2m tokens`. A click on it opens the [page of the workflow](reviewing-changes.md#one-session-its-agents-and-workflows), and a click on the number of agents the page of all agents; the session on screen stays the same.
- A workflow starts its agents as it goes, so how many there will be stands nowhere. The session that starts it can say so with `plannedAgents` in the `args` it gives the workflow, for example `{ "plannedAgents": 948 }`. Then the card has a short bar and `571/948`. Ask your sessions for it in your `CLAUDE.md`. Once more agents have started than were planned, the number is left out again.
- **Context** is measured against the point where the session compacts itself, as in `311K · compacts at 368K`: where it did so the last time, or what its settings say. The bar is amber from 80 percent of that and red from 95. Where that point is not known it is the window of the model. After a compaction it says when that was, as in `compacted at 4:50 PM, was 289K`, until the next answer: Claude Code gives no number before that.
- A card is as high as what is in it. In a low list it gives up lines of text first, then the bar for the context (one that is nearly full has its number beside its name), and at last all cards have two lines, or one. More than 20 sessions are one line each, under the same headers. Its height changes only when a session or a workflow begins or ends, a session asks, fails or ends its turn, a new text is written, or the list gets another size.
- A card keeps its place whatever its session does. A new one comes last in its project, and a new project last of all. Drag a card by the handle at its left, or press `Alt+Up` and `Alt+Down`: it moves within its project. Drag the header, or press the keys on it, to move the project with all its sessions; the folders below keep their order. The order is one for all windows. A card that needs you has an amber edge, and says so beside its name.

**Active sessions on top**, in the View menu under **Group and order**, turns this off. Then the list is as described below.

## The list

Without the cards on top, and behind **All other sessions**, the list is by folder. Under their folder stand the sessions that run, are pinned, need you, ended with an error, are set aside or run in another program, and those that finished and that you have not read. All others are behind **Older** at the end of the list, by folder. While a search or a filter such as **Pinned** is on, everything it finds stands under its folder.

A folder that has none of these, but was used in the last 30 days, still has its name in the list; one with a star always has. Folders in the temporary folder of the computer, and those not used for longer, are only under **Older**. A click on it shows its newest sessions right under it, those of its worktrees too, and the last line, such as "12 more", shows the rest; **Show fewer** in its place takes them away again. A second click on the folder closes it. While it is open, its sessions are not under **Older**, and the folder stays where it is when one of them starts.

A session that you open under **Older** keeps its row there while it is on screen, and goes to its folder when you open another one. So does one that ends on screen.

Under **Older** a folder shows its newest sessions, and **show all** the rest. **Sessions shown for each folder** (10 at first) and **Days a session is shown** (3 at first) in **Global settings** say how many.

- **View** above the list filters it, and opens the session grid, a new window, the quick switcher and other lists.
- **+** starts a session in the Scratch folder, which belongs to no project. The arrow beside it has the other ways to start one, and **Add folder…**.
- A right-click on a session or a folder, or **⋯**, has everything else. All menus have one order: go there, do something with it, look at it, copy, put it away, and last what stops or deletes it. What is rarely wanted is under **More**, and a typed letter goes to the entry that begins with it.
- With the keyboard: `F6` goes from the terminal to the list and back, `Up` and `Down` go through it. With the file panel open, `F6` goes there first, and `Shift+F6` straight to the list.

A row shows how full the context of a session is once a handoff is near, such as `312K`. The small signs behind a name say what is special: pinned, muted, started by a schedule, open in another window. Rest the pointer on one for its meaning.

**Details** in the menu of a session, or behind **…** in the terminal header, shows what its row has no room for: what you asked it last and what it said, what it does now and for how long, the last tests it ran, its context, its session ID, its branch, its agents, its pull requests, the memory its programs use, and the folder it works in, when that is another one than it stands under. The line **Last tests** has the last call of a test program by the session itself, with the line of its output that has the numbers. How they ended is the exit code. Of `npm test | tail` that is the one of `tail`, so there the line has only the numbers, or says that it is not known. When something else ran before the tests or after them, as in `npm run lint && npm test`, an error may be of that, and is not said of the tests. Tests that an agent ran, or a script with a name of its own, are not seen, and files that a shell command or another session changed are not counted. For a session that does not run, it says how full its context was at the end. The text can be selected and copied, and `Esc` or a click elsewhere closes it.

### Filters

**Running**, **Pinned** and **Today** in the View menu leave only these sessions in the list, also those in a folder that is folded. With the filter off, the list is as it was. **Archived** adds the archived ones.

`Shift`+click, or `Shift+Enter`, turns each of the first three round: **Not running** leaves all but the running ones. When there are sessions from a schedule, **More** has **From a schedule**, which can be turned round too.

### Grouping and order

**Group and order** in the View menu groups the sessions:

- by folder
- by state: **Needs you**, **Working**, **Finished, not read yet**, **Idle**, **Set aside**, **Not running**
- not at all

It orders them by last use, by name or by hand. By last use, running ones come first, then pinned ones; **Sort the list now** in the same menu puts the rows in order again. Without folders, each row names its own. **Fold all groups** and **Unfold all groups** are there too.

**One row for work that goes on in a new session**, on at first, keeps one row after `/clear` or a handoff. [More about it](a-day-with-many-sessions.md#work-that-goes-on-in-a-new-session)

Under **By hand**, drag a session by the handle at its left, or press `Alt+Up` and `Alt+Down`. It stays in its group.

Each window has its own choice. The session on screen, and the list while the mouse is on it, stay where they are when a state changes.

### Groups of folders

**Group…**, under **More** in the menu of a folder, puts it into a group with a name of your own. So does dragging its header onto another folder.

- The header of a group says how many sessions run or need you in it. A click folds it, and its menu renames it or takes it apart; the folders stay.
- Drag folders and groups into the order you want, or press `Alt+Up` and `Alt+Down`. In the order by name a group stands at its own name, and a star on one of its folders keeps it at the top; moving one there changes the order to **By hand**.
- Grouped by state or not at all, the list shows no groups.
- Groups are the same in every window, folded or not. They show in the list of the projects made by hand too, and the quick switcher finds folders by the name of their group.
- A worktree goes with its repository.

### All sessions of a folder

The menu of a folder has **Stop all sessions…** while some run there, which names them and asks once, and **Archive all sessions…**, which asks only when one of them runs. With the filter **Archived** in the View menu it also has **Unarchive all sessions**, under **More**, with **Undo** afterwards. A worktree has a menu of its own: its sessions go on, and the question says how many. The header above the active sessions stops all that stand under it, those in worktrees too. Where the list has only worktrees of a repository, its **Archive all sessions…** is for those under it as well.

To bring back only some, choose them in [Tidy up sessions](#tidy-up-many-old-sessions).

### Undo

What is taken away or changed by mistake comes back with **Undo** in the status bar: an archive, a stop at an empty prompt, a new name, labels taken off, a session moved to another project, a folder or session dragged to another place, a bookmark with its note, a corrected line of a plan or todo list, a deleted track, scheduled task or saved prompt.

- The line goes after some seconds, or when the next one comes. After that, type **undo** in the quick switcher: it lists the last 20 of this window, the newest first.
- After a reload of the window only deleted tracks, removed projects, detached folders and deleted scheduled tasks are still in that list. When the window closes or Switchboard ends, the list is empty.
- What was changed again since then, in another window too, stays as it is, and a message says so. After Undo of a new name, a move, labels, a corrected line or the archiving of several sessions, **Undo** is there again, for one pressed by mistake.
- What cannot be brought back is asked about first, and the question says what is lost.

### Hide a folder

**Hide folder** in **Folder settings…** takes a folder out of the lists, and the cross in the header of a worktree does the same for that one. Nothing is deleted. **Undo** is in the status bar; later, **Add folder…** shows it again too.

**Add folder…** opens at the folder you used last, or at the one in **Where to look for new folders** in **Global settings**.

### A folder that was moved or renamed

A session does not open when its folder is gone. **Choose the folder…**, where the terminal would be, asks where it is now. The place in the list, the settings, scheduled tasks and saved prompts go to the new folder. The old sessions stay listed under the old one. This cannot be undone.

### The closed sidebar

A narrow strip shows a sign for each open session, with its state and the first letters of its name. A click goes there, and **+** starts a session in the Scratch folder. A line at its upper or lower end means that more signs are there. It has the color of an alarm if one of them needs you or broke. A click on a session that another window shows brings it to this one, as in the list.

**Open sessions in the closed sidebar** in **Global settings** takes the strip away.

## Go to a session

### Quick switcher

`Ctrl+Shift+P` lists the sessions, up to 60 at a time. Archived ones are there only while they run, or when you type their ID or pull request. Type part of a name, folder or project and press `Enter`. If another window shows the session, that window comes to the front.

Typed text also finds projects and folders (**New session in …**), what the app can do now, such as **Rename this session** or **Open Stats**, and the global settings by their names. What you picked before comes first in its group. Sessions in whose conversation the words are come last, up to 10, with the line. A name that something had in an older version says where it is now. `Ctrl+Enter` on **New session in …** sets the options first. A full path that you paste offers **Add folder**.

### Back and forward

The side buttons of the mouse, `Alt+Left` and `Alt+Right`, or **More** in the View menu go back to the session or page you looked at before in this window, and forward again. A session that has ended or moved to another window is skipped. In a terminal or a text field the two keys belong to the program or the text, and in the file panel they go through its files.

### Search

The box above the list finds words anywhere in your conversations, in any order, and shows the line under a session, unless its name says it already. The best match comes first: titles before text, your words before Claude's, then the newest. A folder, a day such as `14 March` or `Tuesday`, which is the last one before today, and `"an exact sentence"` work too, accents can be left out, and a typing error is mended when nothing matches. A click on a line opens the message history there. **Tt**, in the box while you search, searches titles only, and **Search in this folder** in the menu of a folder leaves out all others. The start of a session ID (6 characters or more), or a pull request such as `#123`, finds a session too.

## Tell sessions apart

- **Names** — Names given in Claude Code are picked up. **Rename…** in the menu of a session changes its name, and so does a double-click on it, which also opens the session.
- **Labels** — **Labels…** under **More** in the menu of a session gives it up to 5 short words. `label:word` in the search box finds them, and so does **Labels** under **More** in the View menu.
- **Colors** — **Color**, under **More** in the menu of a pinned session or a folder, gives it one of sixteen colors, or any other with **Any color…**. One that is too dark or too light to be seen is shown a little lighter or darker. The color of a folder shows in the list and on the header over the cards of its sessions, and **Project color** in the menu of a card sets it too. For a session, a thin mark shows it in the list, the grid, the terminal header and the quick switcher, and a colored circle or square stands in front of the title of the window. Its name is in the tooltip. The color goes where the pin goes.

- **Unread** — **Mark as unread** in the menu of a session puts it among those you have not read, to come back to it. **Mark as read** takes that off.
- **The ID** — **Copy session ID** and **Copy resume command**, under **More** in the menu, are for going on in another terminal.

## Sessions from elsewhere

- **In another program** — A session that runs in another terminal or editor has the mark **elsewhere**, and one in the background service of Claude Code the mark **background**, or **works** or **asks** when it does. Switchboard asks before it opens such a session a second time.
- **Scripted runs** — Runs of `claude -p` and of the Agent SDK are not in the list of sessions, in the quick switcher or in a search. When there are any, **More** in the View menu has a line that shows them. A pinned one stays in the list, and so does one that somebody has gone on with in a terminal.

## Tidy up many old sessions

**Tidy up sessions…** under **More** in the View menu, or in the quick switcher, lists all sessions that do not run, with their last use, messages and size on disk. Those in the archive, of hidden folders and of `claude -p` are there too. Click a column to sort by it.

The field above finds them by words of their name. The filters show only archived ones, those that are not, those not used for 1 to 12 months, with fewer than 3 messages, whose folder is gone, or that a program started.

**Choose** rows with a click, `Shift` and a click, or `Space` and the arrow keys. `Ctrl+A` chooses all that are shown. A session has a mark when it is pinned, has a label, or when a project, a scheduled task or the history of another session points to it. `Ctrl+A` and `Shift` leave it out: choose it by its own row. For links, only the beginning of each history is read.

**Archive** and **Unarchive** can be undone with one click. A session that rests at an empty prompt is stopped and archived at once; one that works, asks, or has text at its prompt is asked about first.

**Delete for good…** takes only archived sessions, asks once for all of them, and moves them to the recycle bin. A session that was used, pinned or labeled in the meantime, or runs again, stays.

A long run can be stopped, and at its end the page says what was not done, and why. Closing the page stops it too.
