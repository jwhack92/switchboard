# claude/git-review: reading what a session changed

The Git tab of a project (public/project-git-view.js, git.js) lists changed files and shows one diff at a time as plain lines. Reviewing what several sessions did is the daily use of it.
1. **Colors by language** in the diff, with the highlighter that CodeMirror already brings in the bundle, applied so that a line's text can never become HTML; words that changed inside a line are marked. Large diffs stay quick: only what is on screen is highlighted, and there is a limit above which it stays plain and says so.
2. **Unified or side by side**, a switch that is remembered; side by side falls back to unified when there is not enough width.
3. **All changes in one scroll**: a switch between one file and the whole list one below the other, with headers that stay at the top, that fold, and that show added and removed lines. Files load as they come near.
4. **From a change to the file**: a click on a line number, and a button on the header, open the file at that line in the app's own viewer. Next and previous change by keyboard, with the keys shown.
5. **Mark as reviewed**: a box per file folds it and counts "3 of 12 reviewed"; when the file changes again the mark goes away. It is kept for as long as the app runs.
Do not change git.js more than needed: it was just hardened (looking at a repository must write nothing into it and start none of its programs). Measure a diff of 20,000 lines and a list of 500 files before and after.
