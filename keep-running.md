# feat/keep-running: sessions go on when Switchboard is closed or restarted
Today every session ends with the app, so the user puts off each update for days. Two other forks have this (a background terminal daemon; sessions moved to the background at quit and attached again). Build our own, small, off at first, for Windows first. Read how the others did it only for ideas; copy no code.

## What the user gets
- A setting "Keep sessions running when Switchboard closes" (off). On, the question at the quit says "Close, sessions go on" as its first choice, beside "Close and end them". A restart for an update takes the first without a question.
- At the next start those sessions are there again as they were: terminal content, state, window, the mark of what needs the user. No "Reopen last sessions" bar for them.
- Somewhere visible: how many sessions go on without a window, and a way to end them all. A user must never be left with programs he cannot see: the icon in the notification area says it too when that is on.
- When the computer shuts down, or the user signs out, all of it ends without a leftover.

## A shape that keeps it small
- One process of its own, the holder: `ELECTRON_RUN_AS_NODE=1` with the app's own Electron, detached, started only when the setting is on and the first session starts. It owns the terminals (node-pty) and nothing else: no database, no settings, no knowledge of Claude. It must be so small that it hardly ever has to change.
- The app talks to it through a named pipe (a Unix socket elsewhere) in a folder only the user can read, with a random secret from a file there: nobody else on the computer may type into a session. Refuse a peer without it.
- In the app a stand-in with the interface that main.js uses of node-pty (pid, onData, onExit, write, resize, kill, pause/resume, clear). main.js should hardly notice. The setting off: node-pty directly, as today, not one line of a difference.
- The holder keeps the last output of each terminal in a ring, larger than main's 256 KB, and numbers it, so that a new app asks "from number n" and gets no gap and no double output. Better still: the app hands over its serialized screen at the quit (session-snapshot.js has one), and the holder adds what came since.
- Versions: the holder says its version. A new app with an old holder works with it while it can, and says so when it cannot ("5 sessions run in an older version. They end when you ...").
- An app that crashes is the same case as a quit: the sessions go on. An app that hangs must not stop the holder: a full pipe pauses the terminals, never memory without a limit.
- The holder ends by itself when its last terminal ended and no app is connected for a minute.

## What else in the app has to know
Find each place that ties a session's life to the app: the quit question, activeSessions, schedules that run in a terminal, tasks (they end, unless simple), the MCP server of a session (a session that goes on has the old port in its environment: say what then works and what does not, and make the new app take the same port when it can), the lock files of the IDE emulation, status files, hooks, "Processes", the restore plan, older-main.js (it ends leftover processes: it must not end the holder), the update of the app while files of it are in use by the holder (Windows locks electron.exe: how does an update of a source checkout and of an installed app go then?).

## How to work
First a trial of the hard parts alone, on Windows 10: does a ConPTY terminal go on when the app that started its holder is killed; does Claude Code notice; does the console window stay hidden; what does the task manager's "End process tree" do. Write down what you saw. If one of these cannot be solved, stop there and say so: that is a good result as well.
Then build it in small commits with tests (the protocol against a stand-in terminal; a gap or a double byte in 10 MB of output over 20 disconnects; two apps at once; a wrong secret; a holder that is killed). A smoke check: three stand-in sessions, quit, start, the text is whole, typing works, one that finished meanwhile says so.
Base: origin/integ/features. Leave perf/close-off-main's terminals for later but keep them in mind: closing a terminal must not block the holder either.
Do not turn it on for the user, and do not touch the running app or real sessions, only trials of your own.
