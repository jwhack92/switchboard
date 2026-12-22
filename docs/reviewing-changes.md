# Reviewing what sessions changed

## One session: Changed files

**Changed files** is a button in the terminal header, and an entry in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history.

- When a turn ends that changed files, the header says how many, also when it was interrupted. A click lists them, and **Review** opens them in the Changes view of the project their folder is attached to.
- When another running session changed one of the same files in the last hour, the header says so.
- Files changed by a shell command are not seen.

`Ctrl+Shift+L` lists the files you last opened in the session.

## A whole repository: Changes

The Git tab of a project has three views, **Changes**, **History** and **Worktrees**. **Changes** shows the branch, the changed files and their diffs: one file or all of them below each other, unified or side by side, in the colors of the language. A changed picture is shown before and after, with its sizes.

- `N` and `P` go to the next and previous change. `O`, or a click on a line number, opens the file there.
- **Wrap lines** off keeps each line on one line. `N` and `P` then also move sideways to what changed in it.
- `R` marks a file as reviewed. The mark goes when the file changes again, and when Switchboard ends.
- Each file names the session that changed it last since its last commit, and how many more did. A click opens the session. This comes from what the sessions reported, so a file changed by a shell command has no session.
- **By session** groups the list by session, **By folder** shows it as a tree of folders. When you come from the **Changed files** of a session, only its changes are shown.
- **Stage** and **Unstage**, or `S`, put a file into the index or take it out again; **Stage all** and **Unstage all** do it for the files in the list. A file with a conflict is left to you. While another Git command changes the repository, nothing is done.

Looking changes nothing in the repository. Staging does, and so do **Add to .gitignore** and saving a file you opened. Switchboard never commits or pushes.

## Many folders of one repository: Worktrees

**Worktrees**, in the Git tab of a project, lists the worktrees of the repository: the branch, the last commit, the sessions in each, how many files are not committed, and how many commits are on no other branch and not pushed. **Size** measures one when you ask. From each you can start a session or a terminal, see its changes, or open its folder.

- **Remove…** deletes the folder of one with `git worktree remove`, after a question. The branch always stays. A worktree cannot be removed while a session or a task runs in it, while it is locked, has files that are not committed or not tracked, holds commits that are on no branch or tag, is in the middle of a merge, a rebase or a series of cherry-picks, or has another repository, a mounted disk or a link that leads out of it. The row or the answer to **Remove…** says which it is.
- Files that Git ignores, such as `.env` or `node_modules`, are deleted with the folder. The question names them, those that nobody can make again first.
- Commits that only the history of that folder still has, such as one made on no branch before you changed to another, go with it too. The question names them.
- **Clean up…** lists those that can go and whose branch is merged into the main one. Nothing is chosen at first. A branch that was squashed into the main one does not count as merged.
- **New worktree…** makes a new branch and its folder, and starts a session in it.

Nothing is removed unless you ask for it.

## Several attempts at one task

**Several attempts…** stands beside **New session** in the menu of a folder, in the menu of its **+**, and in the quick switcher. Type the task, choose the folder, the branch to start from and how many sessions try it (2 to 4), and for each a model and an effort if it is to be another than the usual. Each gets a worktree and a branch, `fix-the-login-1` and so on. Files that are not committed in the folder are not in them; the dialog says how many there are.

The sessions stand at the top of the list under the name of the task, with what each does now, until you decide. **Compare** opens a page with a column for each: its state, how long it worked, tokens, commits, files, and its last answer. Below are the files, those that several of them changed first. Choose one to see its diffs beside each other. They count from the commit the attempts began at, committed or not. The page is read when it opens, when a session of it has finished a turn, and with **Read again**.

**Keep this one…** asks, stops the others, and then offers to remove their worktrees, with the checks of the Worktrees view: one with files that are not committed stays, and the dialog names them. Branches always stay. The one you keep is an ordinary session from then on. Merge its branch when you want to; the app does not.

**Take the group apart** in the menu of the group ends it without stopping anything.
