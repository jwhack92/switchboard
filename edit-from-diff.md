# claude/edit-from-diff: correct a line where you see it, in the changes of the Git tab
Start from origin/integ/features. You have about two hours: push finished steps early, and end with something whole.
The user reads what sessions changed in the Git tab. A small mistake means: open the file, find the place, change, save, go back.
- **Edit** in the head of a file's diff, and a double click or `E` on a line: the right side becomes the editor (public/diff editor parts of the file panel exist: use them, do not build a second one), at that line. Save with Ctrl+S, Esc or a click on Done goes back to the diff, which shows the new state and stays at the same place.
- A session may write the file meanwhile: the same protection as in the editor (compare before writing, a bar that says so, nothing overwritten). Unsaved text outlives a change of the view and is asked for before it would go.
- Also: **Take back this change** for one block of a diff: only the working file, only if the block is still what the diff shows; what was there can be undone with one click.
- Staged views, deleted, binary, renamed files, submodules, line ends and encodings: where it cannot be done, no button.
