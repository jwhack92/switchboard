# Reviewing what sessions changed

## One session: Changed files

**Changed files** is a button in the terminal header, and an entry in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history.

- When a turn ends that changed files, the header says how many, also when it was interrupted. A click lists them, and **Review** opens them in the Changes view of the project their folder is attached to.
- When another running session changed one of the same files in the last hour, the header says so.
- Files changed by a shell command are not seen.

`Ctrl+Shift+L` lists the files you last opened in the session.

## A whole repository: Changes

The Git tab of a project has two halves, **Changes** and **History**. **Changes** shows the branch, the changed files and their diffs: one file or all of them below each other, unified or side by side, in the colors of the language. A changed picture is shown before and after, with its sizes.

- `N` and `P` go to the next and previous change. `O`, or a click on a line number, opens the file there.
- **Wrap lines** off keeps each line on one line. `N` and `P` then also move sideways to what changed in it.
- `R` marks a file as reviewed. The mark goes when the file changes again, and when Switchboard ends.
- Each file names the session that changed it last since its last commit, and how many more did. A click opens the session. This comes from what the sessions reported, so a file changed by a shell command has no session.
- **By session** groups the list by session, **By folder** shows it as a tree of folders. When you come from the **Changed files** of a session, only its changes are shown.
- **Stage** and **Unstage**, or `S`, put a file into the index or take it out again; **Stage all** and **Unstage all** do it for the files in the list. A file with a conflict is left to you. While another Git command changes the repository, nothing is done.

Looking changes nothing in the repository. Staging does, and so do **Add to .gitignore** and saving a file you opened. Switchboard never commits or pushes.
