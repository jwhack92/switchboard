# review-undo-everywhere: does Undo really bring back all of it?

Start from `origin/integ/features-later` (not features-after: that one is frozen; where common.md says features-after, take features-later). Somebody else built claude/undo-everywhere: the last 20 slips of a window are offered in the quick switcher, a deleted schedule comes back, names, labels, moves, drags and bookmarks too, and some questions went because of it. An Undo that brings back half, or something over newer work, is worse than none. Believe neither the messages nor the tests.
1. Each kind, in the real app: do it, go on working for a while so that things have changed (the row renamed again, the project gone, the file written, a new one with that name, the schedule due meanwhile, the session running or ended or gone on to another id, another window did the same), then Undo from the line, from the list, twice, in the other order, in the other window, after a reload, after a crash, after the app was started again. What comes back, what is overwritten?
2. It never overwrites what is newer without saying so; when it cannot be done it says why and changes nothing.
3. Questions that went: is there one now for which Undo is not certain? Then the question comes back.
4. The list says in plain words what each entry takes back, and shows none that does nothing.
5. The other way: an Undo by mistake. Repair what you can show, the smallest change, each with a test that fails without it. Before you push: merge the newest origin/integ/features-later, then the whole suite and `npm run smoke -- --all`.
