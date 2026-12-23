# review-terminal-day: a fresh look at what changed for every terminal today

Start from `origin/integ/features-next` at 69d1bbe6 or later. Read these four changes, each written and tested by one author only: fix/terminal-text-kept (output-tail.js, resize-redraw.js, session-handover.js, kept-return.js, `history` in public/app.js and public/terminal-manager.js, `history-sent` in main.js and preload.js), fix/end-of-quick-programs (pty-spawn.js), fix/no-console-left (console-limit.js, listenTo in main.js), fix/find-after-narrower (searchOnScreen in public/terminal-manager.js).

Every session passes through this code at every opening, so a fault here is seen by everyone. Try to break it, with real terminals and the real xterm, not by reading alone:
1. A page that never gets `history-sent`, gets it twice, gets it before the answer of openTerminal, or for a session that was closed, changed its id, or moved to another window meanwhile: does the terminal stay empty, frozen, at a wrong size, or without keyboard? Is there anything that waits for ever?
2. Size marks in the kept output: never visible, never sent to a program, never in what is copied, searched, saved or exported; cut by the limit of the buffer at any byte; a program that prints something that looks like one; ten thousand changes of size; a session with 20 MB of output, how long does the page take to draw it now against 4184f0d5?
3. Twenty sessions restored at once, three windows, a tab torn off and joined while output runs; a full screen program (alternate screen, mouse, colors) before and after.
4. The end of a program told late: a session that is stopped, restarted or removed within the 15 seconds; quitting the app in that time.
5. Search with wide characters, wrapped lines, and while output arrives.

Repair what you can show, each with a test that fails without it; the smallest change. Say what you attacked that held, with numbers for 2.
