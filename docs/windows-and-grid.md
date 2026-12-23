# Several windows and the session grid

## Several windows

`Ctrl+Shift+N`, or **New window** in the View menu, opens another window. All windows share the same sessions, and each running session is shown in one window at a time.

In a window that has not had the keyboard for a minute, or that is covered, the moving signs stand still, which saves processor time; what they say goes on.

### Move a session to another window

Drag the handle at the left of its row, its grid card header or the terminal header. Drop it on another window, or outside all windows to give it a new one. A right-click on the handle of a row lists the windows; on the terminal header or a grid card it opens the menu of the session, which has **Move to window…**. `Ctrl+Shift+O` moves the session on screen to a new window.

A click on a session that another window shows brings it to this one.

### Close a window

Closing one of several windows does not end its sessions. The status bar of the others offers **Open the window again** for 20 seconds, and later the quick switcher has **Open the closed window again**: the window comes back with all its sessions that still run and that no other window has taken.

On Windows and Linux, closing the last window quits the app and ends all sessions, unless you let them [go on](keep-running.md). Close them one after the other: the next start has the sessions in the windows they were in.

### Full screen

`F11` works everywhere, also in a terminal and in a previewed file. On a Mac it is `Ctrl+Cmd+F`. If a program there needs the key, take it from the app: a click on **None** beside **Full screen**, where the [keys](settings.md#keys) are set. The same goes for `F6`.

## Session grid

`Ctrl+Shift+G`, or **Session grid** in the View menu, shows all sessions open in this window at once, in the order of the list. The folders have headings when that costs no space.

![Session Grid](../build/screenshot-grid.png)

- Every card holds the full terminal of its session, a status dot and the time of the last activity.
- Click a card header to focus it. Double-click it to go back to the single terminal of that session.
- **Mark all as read**, over the cards, takes the mark of a finished turn from all of them; **Undo** in the status bar brings it back.
- **Stop all that are shown…** stops the sessions in the grid after one question, which names them, up to 8.
- The grid stays on when a window reloads, but not after a restart of the app.
