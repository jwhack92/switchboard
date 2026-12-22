# claude/last-gaps: ten small gaps
Start from origin/integ/features (newest). Look first whether each is there by now, build what is not, one commit and one test each.
1. The file viewer and the diff: a button "Open…" with "In its usual program", "Show in folder" and "In an editor" (VS Code, Cursor, Notepad++ and the like when they are found, at the line that is in view; the choice is kept). One function in main that starts it, with the file as an argument and never through a shell.
2. Hide a project or a folder: "Undo" in the note that says so, as for Archive.
3. A star for a project or folder that keeps it at the top of the Sessions list and the Projects tab, whatever was used last. In its menu, not in its header.
4. "Add project…" from the quick switcher, by a path that is typed or pasted as well.
5. The field to start a session: "Put it at the prompt, do not send it" beside sending (Alt+Enter), through the same gate as a saved prompt.
6. Detach and Delete in the Projects tab ask only when something would be lost, with what that is; else they do it and offer Undo where they can.
7. Failures to stop, delete, move and attach stay on screen until they are closed and say what to do next.
8. A sound when a session needs an answer, off at first, one short one made by the page itself (no file from elsewhere), not when the voice says it already, once per question.
9. The title of a window says which project or session it shows, and "Switchboard (2)" for a second copy with a data folder of its own.
10. A grid card of a session that asks a question has the same answer buttons as "Waiting for you", through the same code.
main.js: only what a channel needs.
