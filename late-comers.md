# late-comers: nothing goes away from under the pointer because something else came late

Start from `origin/integ/features-after`. Found by chance: in a window of 1024 pixels the Stop button of the terminal header went 37 pixels to the right some hundred milliseconds after a session was opened, because the name of its model came then and stood to its left. A click in that moment pressed something else. (That one is repaired already, in public/looks.css; do not repair it again.) The user hates it when a click does something else than what was seen, and when the list moves by itself.

1. Make a recorder for the real app (scripts/smoke, a set of its own): for every button, link, row and field that can be seen, its place at each frame. Whatever changes its place or size without a click, a key, a scroll or a new size of the window is written down with what made it move. Slow down what comes late: Git, the disk, the model's name, the limits, pull requests, the network, by 0.3 to 5 seconds each, one at a time.
2. Go through every view, panel, menu, dialog and box this way, at 800, 1024, 1280, 1920 and 2560 wide, at 100, 150 and 200 percent, with 0, 1 and 20 sessions, some of which start, ask, end and reach a limit meanwhile; three windows.
3. Sort by harm: first where a click would press something that ends, deletes, sends or discards; then other buttons; then text that is being read. A list that gets new rows at its end is fine.
4. Repair the ones with harm: keep the place of what comes late from the start, or let it come where nothing stands behind it. Not by delaying what is there, not by an animation, not by ignoring clicks for a time. The smallest change for each, and a check that fails without it.
5. What is left goes into the report as a table: what moves, by how much, when, what is under the pointer then.

Suite and `npm run smoke -- --all` at the end; the new set takes under two minutes in --all.
