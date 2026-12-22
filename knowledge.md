# Knowledge in the Memory tab, part 1: sources, search, links, backlinks

Goal: one place to read and move around what the user and Claude have written down. The Memory tab also shows a knowledge
folder and handoffs, links in notes can be clicked, every note says what links to it, and search covers all of it. Part 2, a
graph of the links, is built later on the link index made here.

## Decided by the owner

- The Memory tab grows; there is no new tab.
- New sources: knowledge folders, handoffs. Plans are only link targets: a link opens them, they are not listed again.
- Knowledge folders and handoffs are read only. Memory notes stay editable as they are.
- Of the handoffs only the last one of each chain is listed, the newest 50.
- Clickable `[[links]]`, backlinks, and search over the new sources.

## 1. Sources (main process)

- A setting "Knowledge folders" in Settings: a list of folders, empty by default, chosen with the folder picker the app
  already uses. No folder of any user is written into the code. A folder that is missing shows as such in Settings and is
  skipped. Files: `*.md` in it, all levels; folders whose name starts with `.` or `_` are left out, symbolic links are not
  followed, at most 5,000 files and 2 MB per file, and what was left out is said.
- Handoffs: `~/.claude/handoffs/*.md`. `~/.claude/handoffs/latest/<slug>.json` has `entries[]` with `session_id`, `path`,
  `written_at`, `consumed_by`, `consumed_at`. An entry is the end of a chain when `consumed_by` is empty or names a session
  that wrote no entry itself. A `.md` that no entry names is a chain of its own. Compare paths without case on Windows. Order:
  `written_at`, else the file's time. The files may be missing, damaged or being written: skip what cannot be read, never fail
  the tab.
- The work belongs where memory files are indexed now (memory-index.js): only changed files are read, in the background, one
  piece at a time, nothing on the main thread that takes long. Follow how it watches and how it tells the windows.
- New index types `kb` and `handoff` in the existing full-text index; look at how `memory` and `plan` are written and removed
  in db.js. A folder taken out of the setting leaves the index and the tab at once.
- None of the new files may become writable: they are not passed to the list `save-memory` checks. Reading goes through a
  check that the file is one the scan found.

## 2. Links (main process, a module of its own, pure where it can be)

- Three kinds: `[[name]]` or `[[name|text]]`, resolved to a note of the same memory folder whose frontmatter `name:` or file
  name matches, then to any project's (same folder first; if several match, all are kept and the page offers them);
  relative `.md` links, resolved against the file's own folder, with `#heading`; `memory:<project>/<file>.md`, resolved to the
  project folder whose name ends with `-<project>`.
- Links in code blocks and inline code do not count. Percent-encoding and spaces work. A link that leaves the known sources is
  not resolved.
- Result: `links` from a file, `backlinks` to it, and the links that lead nowhere, which are counted and shown, never hidden.
  Kept up to date for the changed file only, not built anew.

## 3. The page

- Groups in the Memory tab: the projects as today, then "Knowledge" (one group per folder, by subfolder), then "Handoffs"
  (title, project, date). Closed groups by default when they hold more than 30 files; what is open is remembered.
- Before parsing, `[[name]]` and `memory:` links are rewritten to `#note:` links, which public/markdown-sanitize.js keeps; the
  sanitizer itself does not change. A click, or Enter, opens the note in the same view; http(s) links behave as today. A link
  that leads nowhere looks different and says so in its tooltip.
- Under a note: "Linked from", a list of buttons. Back and forward through the notes read (Alt+Left, Alt+Right and two
  buttons), with the place kept.
- Read-only files show the preview without Save, and say that they are read only.
- The search box of the tab finds in all sources and shows which source a hit is from.
- Everything works by keyboard alone, at 800 pixels, and says in words when a source is empty, loading or could not be read.

## 4. Proof

- Tests first, for the chain rule, the three link kinds, the change of one file, the removal of a folder, and that no new file
  can be saved. Hostile names and contents: a note named `<img onerror=…>`, a link with `javascript:`, a link with `..` out of
  the folder.
- Measure with 500 notes, 500 knowledge files of 20 KB and 400 handoffs: time to the drawn tab, longest time the main process
  does not answer (aim: under 50 ms), and what one changed file costs.
- One run in the real app with invented files, in the way of scripts/smoke, with screenshots that you look at.
