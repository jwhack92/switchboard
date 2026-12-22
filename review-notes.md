# Job: the notes read the user's own files: try to make that go wrong

Start from `origin/integ/features-next`. Your branch: claude/review-notes.

The Memory tab now reads whole folders of notes, indexes them, follows their links, and draws a graph of them (`knowledge-*.js`, `link-index.js`, `public/note-*.js`, `public/knowledge-settings.js`, the search that finds notes and sessions together). Read the commit messages first (`git log --no-merges --format='%h %s%n%b' -- knowledge-index.js link-index.js public/note-view.js`). This reads files a user chose, which can be anything, and keeps what it reads. Assume each guarantee is broken somewhere, and prove it with real files on the disk and in the real app:

- **What is read**: a folder with 20,000 files; a file of 200 MB; a loop of symbolic links; a link that leads out of the folder; a folder inside a folder that is also chosen; `.git` and `node_modules` inside one; files that are not UTF-8, that hold NUL bytes, that are binary with an .md name; names with accents, with `..`, longer than 260 characters; a drive that goes away in the middle; a file that is replaced while it is being read. None of it may stop the app, hold a window, or fill the memory.
- **What is shown**: a note's text goes through the same sanitizer as everything else (no HTML, no script, no `javascript:` link, no image that fetches); a link in a note that points outside its folders, to a program, to a URL; a note that names a file of the user that the app then opens.
- **What is kept**: what lands in the database and how large it grows; whether a folder that was removed from the settings leaves its rows and its text behind; whether a note that was deleted is still found by the search.
- **While nothing happens**: does anything scan, watch or read when the Memory tab is closed, the window hidden, or no folder chosen? Measure it.
- **The graph**: 3,000 notes with 10,000 links at 200 percent, and one note that links to itself; does the layout stop when the view closes?

Repair what is real at its cause, test first, small changes. Say in the report what a user could do to their own app with a note, if anything, and what you could not break.
