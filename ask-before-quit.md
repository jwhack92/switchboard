# claude/ask-before-quit: one question before work is stopped
Start from origin/integ/features, not integ/next. Another run is changing pty-close.js, pty-quit.js, pty-spawn.js and quit-wait.js at the same time: do not edit them; a fault there goes into the report.
Quitting the app, restarting it from inside, and closing the last window stop every session in it. Build one question before that:
1. It comes only when something would be lost: a session that works, one that waits for an answer, a plain terminal with a running program (when that can be known cheaply), a task or a schedule that runs, or text in an editor that is not saved. When all sessions rest at their prompt, no question: they come back at the next start (session-restore.js).
2. It is one in-page dialog (confirmDialog style), names up to six sessions with what they do ("works", "waits for your answer"), says how many more, and what comes back at the next start. Buttons: Stop them and quit, Cancel; the first keyboard focus is on Cancel. A click on a name goes to that session and cancels.
3. Closing one of several windows asks nothing when its sessions go on without it; see what happens today and keep it.
4. It never blocks a shutdown of Windows or a crash recovery, and never asks twice. If a page does not answer in 3 seconds (it hangs), the quit goes on without the question. A second request to quit while the question is open brings it to the front.
5. A switch in Global Settings, on by default.
The worst fault here is an app that cannot be closed: test hidden windows, minimized windows, a window that is loading, a page that crashed, no window at all, an open dialog.
