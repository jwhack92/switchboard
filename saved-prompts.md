# claude/saved-prompts: texts used again and again

The user types the same instructions into many sessions. Build saved prompts:
1. **A list**, for all projects and per project, each with a name and a text of several lines, kept in the app's database (see how settings and projects are stored; a schema change follows the pattern of the migrations in db.js). Add, edit, copy, delete with undo, order by hand; import and export as one Markdown file.
2. **Placeholders**: {project}, {folder}, {branch}, {date}, {clipboard}, and {?question} which asks for a value before use. An unknown one stays as it is.
3. **Using one**: a key opens a small list over the terminal with a filter and a preview; Enter puts the text at the session's prompt and does NOT send it, Ctrl+Enter sends it. It is typed as a bracketed paste, and only when the session shows its prompt: public/prompt-screen.js and public/ctx-handoff.js know how to tell a prompt from a question or a menu. If it does not, say so and type nothing. What the user has already typed there stays.
4. The same list is offered where a new session is started, as its first message, and in the dialog for schedules.
The worst fault here is text sent into the wrong session or into a question: write the tests for that first (session switched while the list is open, moved to another window, ended, busy, a half-typed line).
