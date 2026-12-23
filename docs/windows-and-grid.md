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

`Ctrl+Shift+G`, or **Session grid** in the View menu, shows all sessions open in this window at once, in the order of the list. The cards fill the window. When there are too many for it they scroll, in whole rows, and none is smaller than about 60 characters by 17 lines. The folders have headings when all cards are in view and that costs no space; else each card names its folder.

![Session Grid](../build/screenshot-grid.png)

- Every card holds the full terminal of its session. The line over it has the sign of the list for its state, its name, and what it does: the task it is at, how many agents work, or why it broke.
- **The one that asks** has an amber frame and a filled header with the answers as buttons. It does not blink, and no card moves or changes its size for it. In a small card five answers or more are only their numbers, as in the terminal. When it is out of view, **1 needs you**, over the cards, leads to it, the longest wait first.
- Click a card header to give the card the keyboard. The arrows at its right end, or a double-click on it, show the session alone; `Ctrl+Shift+G` does that for the card with the keyboard. **Grid** in the header of the terminal, or the same key, leads back to the card.
- **Stop** is in the menu of a card: **…**, or a right-click on its header.
- **Mark all as read**, over the cards, takes the mark of a finished turn from all of them; **Undo** in the status bar brings it back.
- **Stop all that are shown…** stops the sessions in the grid after one question, which names them, up to 8.
- The grid stays on when a window reloads, but not after a restart of the app.
