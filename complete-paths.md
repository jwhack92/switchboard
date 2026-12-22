# claude/complete-paths: @files and /commands complete themselves where the app takes text
Start from origin/integ/features. You have about two hours: push finished steps early, and end with something whole.
The New session field, Message all sessions, saved prompts and the notes take text that goes to Claude. In the terminal Claude Code completes @path and /command; in these fields one has to know them by heart.
- `@` after a space or at the start offers files and folders of the folder chosen there: fuzzy, best and recently changed first, ignored files left out, from the index the quick "go to file" already has if there is one (look for it, do not build a second). `/` at the very start offers the commands of claude-commands.js and the user's own commands and skills of that folder and home folder (names and first line of the description; the files are untrusted text).
- Up, Down, Enter or Tab, Esc; the mouse; a screen reader says what is chosen (combobox pattern). While a list is open, Enter does not send. Names with spaces are quoted the way Claude Code needs.
- Files dropped or pasted into these fields become @path; pictures the way paste-picture does it.
- Fast with 100,000 files; the list never holds up typing; nothing is read before `@` or `/` is typed.
