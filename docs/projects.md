# Projects and tasks

## All projects at once

**Projects**, second among the tabs over the list, shows every project in place of the terminal. The Sessions list stays on the left. Every folder you worked in is a project; there is nothing to set up.

- **A row** has the name of the project in its color, when it was last used, its sessions that wait for you or run, and where the project stands. Sessions of its worktrees count with it.
- **The order** — What waits for you comes first, then what runs, then what was used last. While the mouse is on the rows they keep their places.
- **Older**, at the end, has the projects that nothing happened in for 30 days, and the folders for temporary files. One with a star stays above it.
- **A click** on a row opens the [page of the project](#the-page-of-a-project), one on a session goes to that session. `Esc` on the page leads back to the row, and `Esc` there to the terminal. The arrow keys go from row to row.
- **+** in a row starts a session in that project with its usual settings, without a question.
- **Where it stands** is the text of the page of the project, or what its newest session said last. Claude Haiku writes new ones only for the rows on screen that something happened in, after the page was open for three seconds, and for five projects in ten minutes at most. They count with the [texts on the cards](finding-sessions.md#the-active-sessions-on-top) and stop with them.
- **…** over the rows has **Add folder…** and **New project…**.

## The page of a project

Every folder in the Sessions list is a project and has a page. It is there without setting anything up.

- **To it** — A click on its row in **Projects** or on its name over its cards, the small page sign in the header of a folder in **All**, **Open project page** at the top of the menu of a folder, or `Ctrl+Shift+P` and the name of the folder.
- **Back** — `Esc`, **Close**, the same way once more, or a click on a session. The session on screen goes on, and the list stays where it is.
- **What do you want done** — Type it and press `Enter`: a session starts in that folder with it, with the settings of the folder. The text stays there until it is sent.
- **Where it stands** — What was finished last, what is open and what comes next, in a few lines. Claude Haiku writes them from the ends of the last five sessions and from the newest handoff of the folder, only while the page is open and something was used since. They are switched, counted and limited together with the [texts on the cards](finding-sessions.md#the-active-sessions-on-top). With **Write where each session stands** off, the last words of the newest sessions stand there instead.
- **Sessions** — Those that run come first, with what they do now and what is next, then the others, each with a line of what it was about. The search beside it looks only in this project. Sessions of its worktrees are among them.
- **Files** opens the files of the folder beside the page, and **Git history** is there for a repository.

A worktree has no page of its own: its name leads to the page of its project.

## Projects made by hand

A project that you make by hand can have several folders, tracks, a plan and todos. **New project…** makes one, behind **…** over **Projects** and in the quick switcher. It has a row there like the others, and a click on it opens its page, with the list of all that were made by hand on the left. The page puts folders, sessions, a plan, files and Git of one project on one page.

- **New project** over the list makes one: a name, and the folders it works in, as they are or each as a new Git worktree. It gets a folder of its own for its brief, plan and todos.
- **Plan** — This tab shows the phases that sessions keep in `plan-tracker.md`, and the open items of `todos.md`. You can tick them, and start a session on one.
- **New track…** in the menu of a project divides its sessions into lines of work. The Overview then shows the last sessions of each track, and all that run.
- The menu of a project is a right-click on it in the list, or **…** on its page. What belongs to the page and is not needed every hour is there: a new track, its folder, **Mark as done**, and under **More** its scheduled tasks.
- **Mark as done** in the same menu puts a finished project away, and **Reopen project** brings it back. **Remove project…** takes it out of Switchboard; its folder and its sessions stay on disk. [Undo](finding-sessions.md#undo) brings back its tracks, scheduled tasks and list of folders until Switchboard ends.

- **Attach folder…** under **More** in the menu of a project adds a folder, as it is or as a new Git worktree. **Settings** on its page lists the folders with their branches.
- Drag files from outside over the page to copy them into the project: **Recent files** says where to drop them.
- A project can be set aside: it moves to **Set aside** at the end of the list until a time you choose. It is back among the others while one of its sessions needs you.
- **Not merged yet** — A card on the Overview of a project: the branches with commits that are not in the main branch, newest first, and the session that made the last commit where that is known.
- **In the browser** — **Open repository in the browser** is under **More** in the menu of a folder and of a project, when its origin is on GitHub, GitLab or Bitbucket.

The Git tab is in [Reviewing what sessions changed](reviewing-changes.md), the Files tab in [Files beside the terminal](files-and-ide.md#change-files-by-hand).

## Tasks from tasks.json

**Tasks…** in the menu of a folder runs the tasks from `.vscode/tasks.json` and keeps their output. Switchboard shows the commands and asks before the first run, and again when they change.

On the page of a project **Tasks** is a button while one of its folders has tasks, else **Tasks…** behind **…**.

[Scheduled tasks](schedules.md) are something else: they start sessions with a saved prompt.
