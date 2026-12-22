# Reviewing what sessions changed

## One session: Changed files

**Changed files** is a button in the terminal header, and an entry in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history.

- When a turn ends that changed files, the header says how many, also when it was interrupted. A click lists them, and **Review** opens them in the Changes view of the project their folder is attached to.
- When another running session changed one of the same files in the last hour, the header says so.
- Files changed by a shell command are not seen.

`Ctrl+Shift+L` lists the files you last opened in the session.

## One session: what it left behind

**Work of this session**, behind **…** in the terminal header, in the menu of a session and in the quick switcher, opens one page about a session, also about one that has ended.

- The line at the top says whether any of its work is only on this computer: files not committed, commits not pushed, files in no repository. "Pushed" is what the last fetch or push from this computer knew; the page asks no server.
- Each repository or worktree has its commits, the files the session changed that are not committed yet, and its branches that are not merged. A click on a file opens its diff in the Changes view when the folder is attached to a project, else the Git history.
- A commit counts as the session's when git answered the session with it, or when you are its author and it was written while the session worked. When another session worked there at the same time, the page says that it may be of that one.
- Time in which the session waited for you is not in the time it worked.
- **Copy as text** puts the page on the clipboard as short Markdown, for a stand-up or a handoff.

Files changed by a shell command are only counted, since nothing says whose they are. Whether a pull request is merged is not known.

## A whole repository: Changes

The Git tab of a project has three views, **Changes**, **History** and **Worktrees**. **Changes** shows the branch, the changed files and their diffs: one file or all of them below each other, unified or side by side, in the colors of the language. A changed picture is shown before and after, with its sizes.

- `N` and `P` go to the next and previous change. `O`, or a click on a line number, opens the file there.
- **Edit**, `E` or a double click on a line makes the diff an editor at that line, with the text of the last commit beside or above it. `Ctrl+S` saves; `Esc` or **Done** goes back to the same place. When a session has written the file meanwhile, nothing is overwritten and a bar asks what to do.
- **Take back**, the arrow at the right of a change, or `T`, gives the file the lines it had before that change. **Undo** in the status bar puts the change back. What is staged stays as it is. A new file, one that is deleted, binary or a link, and a repository without a commit have no such buttons.
- **Wrap lines** off keeps each line on one line. `N` and `P` then also move sideways to what changed in it.
- `R` marks a file as reviewed. The mark goes when the file changes again, and when Switchboard ends.
- Each file names the session that changed it last since its last commit, and how many more did. A click opens the session. This comes from what the sessions reported, so a file changed by a shell command has no session.
- **By session** groups the list by session, **By folder** shows it as a tree of folders. When you come from the **Changed files** of a session, only its changes are shown.
- **Stage** and **Unstage**, or `S`, put a file into the index or take it out again; **Stage all** and **Unstage all** do it for the files in the list. A file with a conflict is left to you. While another Git command changes the repository, nothing is done.

- **Commit**, below the list, commits what is staged. `Ctrl+Enter` in the message does the same. Your hooks and your signing run as in a terminal, and **Stop** ends them. When one refuses, you see what it printed. If the index is not what the list showed, nothing is committed.
- A message you have not committed stays, also after a restart.
- **Amend the last commit** is there while no remote branch has that commit.
- **Discard changes…** is in the menu of a file: a right-click, or `⋯` beside its diff. Select several files with `Ctrl`+click or `Shift`+click. A changed file goes back to what is staged, or else to the last commit; a new file goes to the recycle bin. What a changed file held goes to the recycle bin first. If the bin does not take it, nothing is discarded.

A few things need a terminal, or Claude: a key that asks for a passphrase, a merge or rebase in progress, and a repository that sets up a filter of its own together with a hook that runs before a commit.

Looking changes nothing in the repository. Staging, committing, discarding and merging do, and so do **Add to .gitignore**, saving a file you edited, and **Take back**. Switchboard never pushes, pulls or fetches.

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

## Bringing the work together: Merge into…

**Merge into…** is at each worktree in the Worktrees view, and in the menu of a worktree in the list of sessions. The main branch is chosen first. It takes Git 2.38 or newer.

- Before anything is done you see the commits, the files with + and −, and whether the branch fits. This look changes nothing in the repository. **Add a branch…** takes more branches along, in the order you give them, and says which one does not fit with which. One that does not fit is left out.
- You choose between a merge commit, whose message you can edit, and a fast-forward where that is possible. Several branches get a merge commit each.
- Where the target is checked out, the merge runs in that folder. Your hooks and your signing run as in a terminal, and **Stop** ends them. Nothing is merged while that folder has files that are not committed, while a session or a task works in it, or when a file that Git ignores would be written over. A session that rests at its prompt is not in the way. Switchboard cannot see what you do in a plain terminal there.
- Where the target is checked out nowhere, no file on disk changes. Your signing is used, but the hooks do not run.
- When a merge fails, for example because a hook refuses, the folder is put back as it was. If a hook had written into the files, its text is in the stash. Of several branches, those merged before stay merged.
- **Ask a session**, at a branch that does not fit, opens the session of its worktree, or a new one, and puts a message at the prompt: which branch to merge, and the files to solve. You read it and send it.
- **Undo** moves the target back. It is there until the target has another commit, a remote branch has the merge, or Switchboard ends.
- Afterwards the Worktrees view offers to remove the worktree, with the same checks as **Remove…**.

Switchboard never pushes, pulls or fetches, and touches no branch but the one you merge into.
