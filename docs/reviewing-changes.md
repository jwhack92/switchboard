# Reviewing what sessions changed

## One session: Changed files

**Changed files** is a button in the terminal header, and an entry in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history.

- When a turn ends that changed files, the header says how many, also when it was interrupted. A click lists them, and **Review** opens them in the Changes view of the project their folder is attached to.
- When another running session changed one of the same files in the last hour, the header says so.
- Files changed by a shell command are not seen.

`Ctrl+Shift+L` lists the files you last opened in the session.

## One session: what it left behind

**Work** in the terminal header, or **Work of this session** in the menu of a session and in the quick switcher, opens one page about a session, also about one that has ended.

- The line at the top says whether any of its work is only on this computer: files not committed, commits not pushed, files in no repository. "Pushed" is what the last fetch or push from this computer knew; the page asks no server.
- Each repository or worktree has its commits, the files the session changed that are not committed yet, and its branches that are not merged. A click on a file opens its diff in the Changes view when the folder is attached to a project, else the Git history.
- A commit counts as the session's when git answered the session with it, or when you are its author and it was written while the session worked. When another session worked there at the same time, the page says that it may be of that one.
- Time in which the session waited for you is not in the time it worked.
- **Copy as text** puts the page on the clipboard as short Markdown, for a stand-up or a handoff.

Files changed by a shell command are only counted, since nothing says whose they are. Whether a pull request is merged is not known.

## A whole repository: Changes

The Git tab of a project has two halves, **Changes** and **History**. **Changes** shows the branch, the changed files and their diffs: one file or all of them below each other, unified or side by side, in the colors of the language. A changed picture is shown before and after, with its sizes.

- `N` and `P` go to the next and previous change. `O`, or a click on a line number, opens the file there.
- `R` marks a file as reviewed. The mark goes when the file changes again, and when Switchboard ends.
- Each file names the session that changed it last since its last commit, and how many more did. A click opens the session. This comes from what the sessions reported, so a file changed by a shell command has no session.
- **By session** groups the list by session. When you come from the **Changed files** of a session, only its changes are shown.

Looking changes nothing in the repository. **Add to .gitignore** does, and so does saving a file you opened.
