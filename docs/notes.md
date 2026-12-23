# Agent files and notes

The **Agent files** tab lists the files that Claude reads, and your own notes beside them:

- `CLAUDE.md`, memory files, commands and skills, global and per folder. You can edit them.
- **Knowledge** — your own folders of `.md` files. Read only.
- **Handoffs** — the last notes that a session wrote for the next one. Read only.

A click on a group opens or closes it, and it stays so. A group of more than 30 files is closed at first.

## Choose knowledge folders

**Knowledge folders** in **Global settings** has **Add folder…** and **Remove**. A change applies at once, without **Save**. Removing a folder leaves its files as they are.

- Folders whose name starts with `.` or `_` are left out. So are symbolic links, files over 2 MB, the folder `node_modules`, and what comes after the first 5,000 files or 100 MB of a folder. A file that is no text is listed, with the reason, and not searched. The list says what is missing.
- A file that changes on disk is read again by itself, also while it is open.
- A folder that is not there is skipped, and is back when it is found again.
- An exported settings file does not have the folders: they belong to this computer.

## Read a note

Links between notes can be clicked:

- `[[name]]` and `[[name|text]]` lead to the note of that name: by its file name, or by `name:` in its front matter
- A Markdown link to a `.md` file leads there by its path, from the folder of the note
- `memory:project/note.md` leads to a memory file of a project
- `#Heading` at the end of any of them goes to that heading

When several notes have the name, a list asks which one. A link in red leads nowhere. In an agent file, a link to another file of the project opens that file, read only.

Under a note stands which notes link to it, and which of its own links lead nowhere.

**Back** and **Forward** over a note, `Alt+Left` and `Alt+Right`, and the side buttons of the mouse go through all that the window showed: notes, sessions, pages. A note comes back at the place where you left it.

## The graph

**Graph**, the button beside the search, draws the notes as dots and the links as lines. Each folder has a color.

- **This note** shows the open note and what is up to three links away. **Everything** shows all notes, and is there first when no note is on screen.
- **Filter** dims all but the notes whose title or folder has the words.
- Drag to move, turn the mouse wheel to zoom, and click a dot to open its note. **Fit** shows everything again.
- With the keyboard: the arrow keys go from dot to dot, `Enter` opens the note, `Esc` closes the graph.
- **List** shows the same notes and links as text.

## Search

The search box over the **Agent files** finds words in all of these files. Over the **Sessions** list it finds sessions, and says above the list how many notes match too. A click on that line shows them, and the same works the other way round.

When the box is limited to one folder or project, only its sessions are searched.
