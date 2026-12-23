# Projects and tasks

## Projects

The Projects tab puts folders, sessions, a plan, files and Git of one project on one page.

- **New project** over the list makes one: a name, and the folders it works in, as they are or each as a new Git worktree. It gets a folder of its own for its brief, plan and todos.
- **Plan** — This tab shows the phases that sessions keep in `plan-tracker.md`, and the open items of `todos.md`. You can tick them, and start a session on one.
- **New track…** in the menu of a project divides its sessions into lines of work.
- **Mark as done** in the same menu puts a finished project away, and **Reopen project** brings it back. **Remove project…** takes it out of Switchboard; its folder and its sessions stay on disk.

- **Attach folder…** under **More** in the menu of a project adds a folder, as it is or as a new Git worktree.
- A project can be set aside: it moves to **Set aside** at the end of the list until a time you choose. It is back among the others while one of its sessions needs you.
- **Not merged yet** — A card on the Overview of a project: the branches with commits that are not in the main branch, newest first, and the session that made the last commit where that is known.
- **In the browser** — **Open repository in the browser** is in the menu of a folder, and under **More** in the menu of a project, when its origin is on GitHub, GitLab or Bitbucket.

The Git tab is in [Reviewing what sessions changed](reviewing-changes.md), the Files tab in [Files beside the terminal](files-and-ide.md#change-files-by-hand).

## Tasks from tasks.json

**Tasks…** in the menu of a folder runs the tasks from `.vscode/tasks.json` and keeps their output. Switchboard shows the commands and asks before the first run, and again when they change.

[Scheduled tasks](schedules.md) are something else: they start sessions with a saved prompt.
