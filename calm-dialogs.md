# calm-dialogs: every question and every dialog short, in one form, and safe by default

Start from `origin/integ/features-after`. The user is easily annoyed by clutter and long texts, and decides quickly. Menus, the list, the header, the projects page and the status bar were made calm already (claude/calm-*; read their commit messages for the rules they set). The dialogs were not.
1. List every dialog and question of the app (confirmDialog, alertDialog, forms, the question before a quit, those of worktrees, stops, archive, delete, remote, schedules, settings that ask): its title, its text, its buttons in order, what Enter does, what Escape does, where the keyboard is, and what it says that the user knows already.
2. One form: the title says what will happen as a question with the name of the thing; one or two short sentences with what is lost, or nothing if nothing is; the button says the verb; what cannot be undone is never what Enter does by itself; Escape and a click beside it always leave everything as it was, and text that was typed is still there the next time. Two buttons, three where the third is really used.
3. Where there is an Undo, does it need a question at all? Take away the question where nothing can be lost and Undo is there, and say which in the report. Never where a session at work is stopped or a file goes.
4. Long lists in a question: the first few and how many more. Nothing jumps when an answer of the main process comes later.
Count before and after: dialogs, words, buttons. Pictures of ten of them, dark and light, at 1366 by 768 and at 150 percent; look at them yourself.
Change words and order, not what they do. Tests and docs that name the texts go along. Suite and `npm run smoke -- --all` at the end.
