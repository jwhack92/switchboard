# claude/agents-page: see what the agents of a session do
Start from origin/integ/features (newest). Read session-work.js, session-agents.js, workflow-scanner.js, session-files.js, the message history (public/jsonl-viewer.js) and sidebar-details.js first: the card of a row names running agents and shells, nothing shows what they do.
Sessions often start ten or thirty agents, some through workflows with phases. The user wants to know: which run, which hang, which failed, what did they answer, without going through the terminal.
1. A page of the session ("Agents", from the terminal header's menu, the row menu, the names in the card, and a key that is free): a list of its agents, newest first, running ones on top; each with its name, type, model, how long, tokens when the transcript says them, the last thing it did in one line ("Reads db.js", "Runs npm test"), and running, silent for N minutes, done, failed or stopped. Agents of a workflow stand under it by phase, with "12 of 30 done".
2. Beside or below it the conversation of the chosen agent, through the message history that exists, growing while it runs; its task (the prompt) and its last answer can be reached at once and copied.
3. A filter "running", "failed", and search in names and answers.
4. Agents started by agents: indented under their parent when the files tell.
5. It works for a session that has ended, too.
Transcripts of agents can be many (500) and large (50 MB): read only heads and tails for the list, off the main thread or in slices, nothing while the page is closed, no second watch on the same folder. Measure with 500 invented agents: list under 300 ms, no block of the main process above 50 ms.
Text from transcripts is untrusted: textContent only. Pictures at 1100 and 800 wide, dark and light; look at them.
