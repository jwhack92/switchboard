# claude/editor-2: files and changes, second round
Start from origin/integ/features (newest). Look first what is there by now.
1. The editor: several cursors and selections (Alt+click, Ctrl+D for the next same word, column selection with Alt+drag), fold code, go to line, comment a line, indent with Tab only when that is expected and always a way out for the keyboard; the usual keys, listed in public/keyboard-keys.js where the app lists the editor's.
2. The list of changed files as a tree of folders, beside the groups by kind and by session that exist, remembered; folders with a single child in one line; the number of changes on a closed folder.
3. In the list of changes: "Discard…" exists or not? If not, leave it. Stage and unstage one file or all, only with git's own commands, never with a running index.lock, and shown at once. No commit, no push.
4. Side by side and one column for a diff, whichever is missing; words changed in a line marked; long lines wrap or not (one switch); next and previous change by key; a file of 20,000 lines with 3,000 changes stays under 100 ms per action (measure).
5. Images in a diff: before and after next to each other.
6. A Markdown preview that follows the editor's position and back, tables and check boxes, links between files, headings as an outline.
Do not touch public/sidebar*.js, main.js only where a new channel needs it. Each in its own commit with tests, and one smoke step for all.
