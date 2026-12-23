# Projects and tasks

## Projects

The Projects tab puts folders, sessions, a plan, files and Git of one project on one page.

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
