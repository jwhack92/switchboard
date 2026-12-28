# Notes

**Notes**, the tab with the notebook, lists what was written down: by you, by Claude, and by one session for the next. The buttons over the list choose a kind, and the choice is kept:

- **All** — every kind, the note that changed last on top. Each row says its kind, and its folder where that is known.
- **Memory** — `CLAUDE.md`, memory files, commands and skills, global and per folder. You can edit them.
- **Plans** — what Claude wrote in plan mode. You can edit them, and **Back to its session** leads to the session that wrote one.
- **Handoffs** — what a session wrote for the next one, the newest first, each under what it is about and with its project. Read only.
- **Knowledge** — your own folders of `.md` files. Read only.

A long list begins with 50 rows, and **Show more** adds to them. In **Memory** and **Knowledge** a click on a group opens or closes it, and it stays so. A group of more than 30 files is closed at first.

Another kind, another tab or a search takes nothing from a note that you are editing: the text that is not saved is there when you open the note again. A plan or a memory file that is deleted meanwhile stays in the list, marked **unsaved text**, until you save that text or throw it away.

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

When several notes have the name, a list asks which one. A link in red leads nowhere. In a memory file, a link to another file of the project opens that file, read only.

Under a note stands which notes link to it, and which of its own links lead nowhere.

**Back** and **Forward** over a note, `Alt+Left` and `Alt+Right`, and the side buttons of the mouse go through all that the window showed: notes, sessions, pages. A note comes back at the place where you left it.

## The graph

**Graph**, the button beside the search, draws the notes as dots and the links as lines. Each folder has a color. A handoff that a later one followed is not in it.

- **This note** shows the open note and what is up to three links away. **Everything** shows all notes, and is there first when no note is on screen.
- **Filter** dims all but the notes whose title or folder has the words.
- Drag to move, turn the mouse wheel to zoom, and click a dot to open its note. **Fit** shows everything again.
- With the keyboard: the arrow keys go from dot to dot, `Enter` opens the note, `Esc` closes the graph.
- **List** shows the same notes and links as text.

## Search

The search box over the **Notes** finds words in all kinds, whichever was chosen. **Memory**, **Plans** and the others then show the hits of that kind alone. Over the **Sessions** list it finds sessions, and says above the list how many notes match too. A click on that line shows them, and the same works the other way round.

When the box is limited to one folder or project, only its sessions are searched.

## Ask a question

`Ctrl+Shift+Q`, or **Ask** beside the search of the **Notes**, opens a page with a field. Type a question and press `Enter`. The notes that match come first, then a short answer from them. A click on a note or on a source opens it at that line.

- **Stop** ends an answer. You can leave the page while one comes: it is there when you are back.
- The field under an answer takes a follow-up. **New question** starts anew. What stands on the page is kept only in this window.
- **Put in** types the question, the answer and its sources at the prompt of the session you came from. You send it.
- **Continue as a full session** starts a session that looks further, has it checked, and writes what is new into the knowledge folder.
- When the notes do not answer the question, the page says so and does not guess.

**Ask the knowledge base** in **Global settings** has what it uses. A change applies at once.

- **Folder that is asked**: one of your knowledge folders.
- **Use the search tool of this folder**: a folder can have a search program of its own, `_kb/kb.py`. It is off until you turn it on, because it is run as a program at each question. Without it, or when it fails, Switchboard searches.
- **Model**: Haiku at first.
- **Answer by itself**: off, the notes are listed and a button asks for the answer.

The answer comes from Claude Code and uses your plan. It may read the notes of that folder and nothing else, and it changes nothing.
