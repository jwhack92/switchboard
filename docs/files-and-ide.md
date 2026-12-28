# Files beside the terminal, and IDE emulation

## Look through the folder of a session

**Files** in the terminal header browses the folder of a session in a panel next to the terminal. File names and paths in the terminal output open there too: those that a click opens are blue, unless they have a color of their own, as in a diff. What Claude Code runs and what that prints is not blue, since it changes all the time while it works, but a click opens the names there too. When several files fit a name, you choose from a list. A name without a folder is looked for first in the folder that the same sentence names, as in “REPORT.md and Counts by store.xlsx, both in C:\work\reports”, then in those of the session; for a list, the folder can stand in the line above it. A workbook, a Word document or another file that has no preview here, but is safe to open, opens in its usual program.

- **Up** — The arrow up in front of the path, the row `..`, `Backspace` or `Alt+Up` go to the folder above, as far as the drive, and the folder you came from is chosen there. The house goes back to the folder of the session. The two arrows, `Alt+Left` and `Alt+Right`, go through what you had open.
- **The path** — Click a part of it to go there. Click beside it, or press `Ctrl+L`, to type or paste the path of a folder or file.
- **Sort by** — Click **Name**, **Changed** or **Size** over the list; a second click turns the order around. Folders stay on top. In a narrow panel the size goes first, then the date; the order is also in the menu **…**.
- **By hand** — The menu of a row, or of the empty space below, makes, renames and deletes files and folders, with the rules of the Files tab below. **New session here** starts one in that folder. A folder in which an open session works is neither renamed nor deleted.
- A file without a preview, such as a workbook, opens in its own program. For one that could start something, its row says that it stays closed, and **Show in folder** leads to it.
- The list follows what changes in the folder, within a few seconds. `F5` reads it at once.
- **Find** — The field above the list finds files by a few letters of their name, and words in the files of the whole folder. Ignored files are left out in a Git repository.
- **Replace** — The arrows beside it (`Ctrl+H`) open a second field that replaces what was found: one match, all of a file, or all, each shown with the new text beside the old one. A file that changed since the search is left as it is and named, text that is not saved is changed in its editor, and **Undo** takes a replace back.
- **Go to symbol** — In an open file, `Ctrl+J` lists its functions, classes and headings to go to. It is also behind **…**, with **Go to line**, **Wrap lines**, **Copy path** and the ways to open the file in another program.
- **Sessions that changed it…** — In the menu of a file, also in the **Files** tab of a project: the sessions that changed it, the last one first, also long ago and in another worktree. A click shows the change in the message history. Only sessions that ran in that repository or run now are looked at. What a shell command changed, or what the file was called before, is not known; the menu says so, and how many sessions it left out.
- **Files you had open** — `Ctrl+Shift+L` lists the files you last opened in the session.

**Save** is there once you have typed something, and `Ctrl+S` does the same.

## Change files by hand

The **Files** tab of a project shows the project folder with an editor beside it:

- **New file** and **New folder** go into the chosen folder. `F2` renames in the row, and a name that Windows does not allow is said while you type.
- Drag a file or folder onto a folder to move it, or use `Ctrl+X` and `Ctrl+V`. `Ctrl+Z` takes back the last rename or move. An open file follows its new name and keeps unsaved text.
- Drop files from Explorer on a folder to copy them there.
- `Delete` moves to the recycle bin, after a question that says how many files are in a folder and which text is not saved.

The list beside a terminal does the same, but for moving and copying in.

Nothing there replaces a file: when a name is taken you are told, and choose. Nothing leaves the project folder, also not through a link.

## Plans and memory files

**Notes**, the tab with the notebook, lists them, with your handoffs and your own folders of notes. [More about it](notes.md)

- **Plans** — View and edit the plan files in `~/.claude/plans`. **Back to its session** opens the session that wrote the plan. If you changed it, it is saved first, and the prompt says that the plan is to be read again; you send it.
- **Memory** — View and edit `CLAUDE.md`, memory files and other Markdown files that Claude uses, global and per folder.

## Use Switchboard as an IDE for Claude

![IDE emulation](../build/screenshot-ide.png)

A file change that Claude proposes appears as a diff that you can edit, accept or reject. **Inline** and **Side by side**, behind **…**, are two views; in the inline one you can accept or reject single chunks, then accept the result. When the file changes on disk meanwhile, a bar above the diff says so.

This is off by default: turn on **IDE emulation** in **Global settings**. It applies to sessions started after that. A file that Claude only opens gets a tab, and a line in the status bar offers **Show**: the panel does not open by itself for it. Leave it off to let Claude use your own editor, such as VS Code or Cursor.

When a session went on while Switchboard was closed, Claude Code can have lost its connection. The header of the session then has the button **Connect again** ([more about it](keep-running.md#limits)).
