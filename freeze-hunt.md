# freeze-hunt: what still stops the window with 14 to 30 sessions

Start from `origin/integ/features-after`.

Tonight a fault was found that no check had seen for weeks: with more than 8 sessions in a window every switch between two of them stopped the page for 2.3 s on a slow computer, because terminals that are not on screen were drawn without WebGL and each character was measured anew. The repair is on the branch fix/hidden-not-drawn (or merged by now; look, and work on top of it). It stayed unseen because the checks used few sessions, screens with little text, and looked at the sum and not at the longest stop. Find the others of its kind.

1. Build the day of this user in the real app: 20 sessions (then 30) in three windows, screens full of colored text at 160x50, a long scrollback, half of them printing, 60 projects, 1,500 old sessions, a file panel open, the CPU slowed four and six times (Emulation.setCPUThrottlingRate).
2. For everything done daily record the longest single stop of the page and of the main process, not the average: switch by click and by key, to a session seen long ago, open, stop, start, grid on and off, a window made smaller, a reload, another font size, another theme, search, filter, the Projects tab, a diff, Message all, a session that prints 5,000 lines while another is typed into, the wait of a key meanwhile, coming back after an hour in the background.
3. For every stop above 100 ms unslowed, or above 300 ms slowed four times, find the cause in a profile, not by guessing. Repair the worst first, with the smallest change, and a test that counts the work done (how often something is drawn, measured, read, laid out) and not milliseconds.
4. Nothing may be missing afterwards: text, marks, colors, the place in the list. Prove it for each repair by comparing with what the app without the repair shows.
5. Leave a lasting check in the smoke set that uses 14 sessions with full screens and fails when a switch stops the page for longer than a limit that is generous but would have caught this fault.

The report: a table of each action with the longest stop before and after, unslowed and slowed four times.
