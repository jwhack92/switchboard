# review-in-place: the clicks that changed today, all of them together

Start from `origin/integ/features-next` at 54f3a5aa or later. Five branches changed what a click does, each written and tested by one author only: a project opens where it stands (fix/expand-in-place), claude/surprise-projects, claude/surprise-terminals, claude/surprise-files, claude/surprise-list. They are merged now, and nobody has tried them together. This goes to the user with the next update, and every click of the day passes through it.

The rule they follow: what a click opens appears where the click was, and nothing else moves. Try to break it in the real app, with 60 projects, some worktrees, folder groups and stars, 20 sessions that run in three windows, at 1280 and 800 pixels width:
1. Mixtures: a project opened in place, then a search, a filter, another grouping or order, a drag, archive with Undo, a star, a reload, a second window; and back again. Is the list afterwards as it was before? Does a session appear twice, or nowhere?
2. public/list-stays.js keeps the row of the session on screen. A session that starts, ends, is renamed, changes its id, is moved to another window, archived or removed while it is kept; the switch from it to another one and back within a second; output and turns that end meanwhile.
3. The guard for double clicks in public/sidebar-layout.js: quick clicks on two different rows, a click after a drag, clicks by a screen reader or a script (detail 0), touch, keyboard. Does it ever swallow a click that was meant?
4. Keyboard: focus after each of these, the arrow keys over opened and folded parts, Escape. Is a key ever lost or sent to a terminal?
5. How long a draw of the list takes now against 4184f0d5, with 1500 sessions, folded and with ten projects open.

Repair what you can show, each with a test that fails without it; the smallest change. No new features, no new look: others change the details card, the header of a terminal and the line "4 more" of an opened project at this moment. Say what you attacked that held, with numbers for 5.
