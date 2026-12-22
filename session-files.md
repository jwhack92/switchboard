# claude/session-files: which files a session touched

When several sessions work in one folder, Git cannot say which of them changed what. The transcripts can.
1. **A list for a session**: every file it read, wrote, edited or created with the file tools (Read, Write, Edit, MultiEdit, NotebookEdit), newest first, with the kind, how often, the time of the last one, and whether a subagent did it. Files of its subagents belong to it. A filter "changed only", on by default. A click opens the file in the app's viewer; from a change one gets to its place in the message history.
2. **Two sessions on one file**: when another session that is running now has changed the same file in the last hour, both are named at the file, and the session's header shows a quiet note with a click to the list. This is the most useful part: it warns before work is lost. It must be right about paths (upper and lower case on Windows, slashes, links, worktrees: the same path in two worktrees is two files).
3. **Where**: a button in the session's header and an entry in its menu; as a panel like the message history.
How to read: transcripts are large (100 MB happens) and grow all the time. transcript-tail.js, jsonl-scan.js and token-usage*.js show how the app reads only what is new, off the main thread; do the same, do not add a second full read of the same file if one is already made. A Bash command that changes files is not seen this way: say so in the panel in one short line.
Measure: time to the list for a transcript of 100 MB, and the cost per second with 10 sessions writing.
