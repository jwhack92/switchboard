# claude/list-views: the list of sessions the way the user thinks of it now
Start from origin/integ/features (newest). The Sessions list is grouped by folder. With twenty sessions in twelve folders the question is often "which work, which wait for me, which are done".
1. In the View menu: "Group by" folder (as today), state, or nothing. By state: Needs you, Works, Finished and not read, Open and quiet, Set aside; empty groups are not drawn; each row then names its folder in small type. A session that changes its state does not jump away under the pointer or while it is the one on screen (public/sidebar-motion.js knows how the list waits).
2. "Order": last used (as today), name, or by hand (what dragging makes).
3. Both are kept, per window, and the count line, Older, search, the filters, the arrow keys in the list, dragging, and the quick switcher go on working in each.
4. A strip for a sidebar that is closed: 40 px wide, a sign for each open session with its state and a tooltip, a click goes there, and "+". In Settings it can be off; then the closed sidebar is as today.
5. Speed: 200 open sessions and 5,000 old ones draw anew in under 30 ms in every grouping (there is a measurement with invented data, `--page-speed`).
Look at the pictures you make at 185, 260 and 400 px, dark and light.
