# A trial of origin/integ/features with real Claude sessions (Windows, not in the cloud)
A throwaway copy: its own data folder (SWITCHBOARD_DATA_DIR), a scratch folder for the sessions, at most 4 sessions at a time with small harmless prompts, never in Git Bash (PowerShell 7). One result per line: what was done, what was expected, what was seen. A picture of each state in dark and in light. Faults are repaired on fix/real-sessions, with a test.
Two windows A and B, both shown, scale 125 %.
1. A permission prompt in a session of window A while B has the focus: both count lines say "1 needs you", the row has the flag, the taskbar button of A carries the amber sign and flashes until A has the focus or for 10 s, the voice says it once (if it is on).
2. The same in the session in front: flag and count, no voice, no flash.
3. Answer yes, the next one no: the flag goes in both windows at once, and does not come back later in the turn. Also with several questions in one panel, a plan that waits for approval, and a dialog the user opened alone (/model): that one is no question.
4. End the program of a session from outside: red "exited N" in both windows and on the taskbar until it is dismissed. Open it again: no red.
5. A workflow and, separately, an agent in the background: the turn ends while they go on. Within 5 s the row says "wf 1/3" or "2 agents" and not "finished"; the card beside the row names them; a new prompt meanwhile shows it working; when they end, the row turns to finished or idle within some seconds.
6. "Set aside" a session with an open question, for a time and "until it does something new": not counted anywhere, back at the right moment, still aside after a new start of the app.
7. "Waiting for you" (Ctrl+Shift+A) answers a permission prompt, a question with several choices and one with free text, of both windows, without going there: what reaches the session is exactly what was chosen.
8. /remote-control: the mark, open and copy of the link. /clear, /compact, /resume and /rename: the row, its name and its number stay right, nothing doubles.
9. The start field, a saved prompt at the prompt, a picture pasted, a file dropped, a long text of 300 lines pasted: all arrive whole and once.
10. "Since you were away" after ten minutes with the computer locked (or the setting's time made shorter): is each line true?
11. Quit with two sessions at work: the question, then nothing left of the app after 20 s (process list); start again, reopen: the same sessions, each once.
Where Claude Code now prints or draws something else than the app expects, keep the exact bytes of the screen as a small fixture without any private text: the readers (public/prompt-screen.js, session-signals.js, cli-status.js, public/session-links.js) are tested with those.
