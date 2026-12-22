# claude/reading: copying from and reading in the message history

public/jsonl-viewer.js, history-*.js show a session's messages.
1. **Copy** a message or one code block with a button that shows on hover and on keyboard focus; a message copies its Markdown source, a code block its text without the prompt or line numbers. A selection over several messages copies clean text. Copied text of a terminal selection: lines that the terminal wrapped are joined again (look at what copy-text.js does already).
2. **Jump**: keys for the next and previous message the user wrote; a small list of the user's own messages at the side or behind a button, to jump by; "newest" when far up. A long tool result is folded to a few lines with its size, and unfolds.
3. **Export** of the conversation, or of what is selected, as one Markdown file, with a choice to leave out tool calls; the user picks the place with the system's save dialog.
4. **Front matter** of Markdown files (memories, skills, agents) is shown as a small, quiet table above the text and not as a rule and run-together words, in every Markdown preview of the app.
5. **Times**: each message has its time; a day's change gets a line; hovering shows how long the step took and its tokens if the transcript knows them.
The history of a transcript of 100 MB must open as fast as before: measure it before and after.
