# claude/small-things: small things other versions have
Start from origin/integ/features (newest). For each: look first whether it is there; when it is, make sure it works and go on. One commit each, with a test, in the way this app does such things.
1. An archived session that is started or resumed again leaves the archive by itself.
2. The right-click menu of a project folder: "Open the repository in the browser" when its origin is on github.com, gitlab.com or bitbucket.org (https address made from the remote, never with a user name or a token in it).
3. The memory all sessions use together, beside "Processes" in the status bar, read with what the process view reads already; no more than one reading in 30 s, none while the window is hidden; a hint when the computer has less than 10 % free.
4. Pictures in the Changes view and in a diff: before and after side by side, with their sizes. Read as the file viewer reads them, with its limits.
5. The time a usage limit resets says "today 14:00", "tomorrow 09:00" or the weekday.
6. GIT_EDITOR, GIT_SEQUENCE_EDITOR, VISUAL and similar that a running Claude session or an editor has set are not handed down to new sessions (pty-env.js), but what the user has set himself is.
7. Runs of the Agent SDK and of "claude -p" (their transcripts say so) are left out of the session list, behind a filter "Show scripted runs".
8. A question or a notice the app has shown is one line in main.log (kind and time, never its content).
The rows of the sidebar (.session-item) are being rebuilt by somebody else: do not change how a row looks.
