# filter-place: after a filter the list is not where it was (small job)

Start from `origin/integ/features-next` at f954b069 or later. On GitHub's Ubuntu this check failed in both runs of today, always the same way: second set (`--more`), scripts/smoke/folded.js, "rows behind "show all" come when it is clicked ...": `the list is not where it was before the filter`. The list was scrolled to 40, the filter Pinned went on and off again, and scrollTop was not 40. The same check passes on Windows 10. The code: `filter()` and `goBack()` in public/list-place.js, setFlags in public/view-menu.js.

1. Reproduce it: `xvfb-run -a npm run smoke -- --more`, on screens of 1280x1024 and 1024x768, also with all processors busy. Put the numbers into the message of the check (scrollTop, scrollHeight, clientHeight, the row on screen).
2. Find the cause, do not guess: is the list shorter at the moment it is scrolled back (rows that slide in, a fold that is still closed, a draw that comes later), does the browser hold on to a row (overflow-anchor), or does follow() move it because another session is on screen? Then say whether a user can meet it.
3. If a user can: repair it in public/list-place.js with a unit test that fails without the repair, for the search as well, which uses the same goBack(). If it is the check alone: repair the check, and say why the app is right.

Nothing else in this job. No whole smoke --all at the end: the suite, `--more` twice and `--stays-old` once are enough.
