# Reviewing what sessions changed

## One session: Message history

**Message history** in the menu of a session, or behind **…** in the terminal header, shows its conversation without starting it.

- **Find** searches all of it. **My messages** lists what you wrote.
- A button on each message and code block copies it. **Export** behind **…** saves the conversation or the selected part as a Markdown file. **Copy session ID** is there too.
- A link at an agent call opens the conversation of that agent, and **Back** returns.
- **B** sets a bookmark on a message, with a note if you want one; **Bookmarks** lists them; the button is there once there is one.
- Mermaid diagrams are drawn, here and in the preview of Markdown files.

## One session: its agents and workflows

**Agents** behind **…** in the terminal header, in the menu of a session, or `Ctrl+Shift+X`, lists the agents of a session, those that run on top: what each did last, for how long it runs or how it ended. A click shows its conversation, which grows while it runs, with its task and its last answer.

- A click on a workflow, there or on the card of its session, opens the page of that workflow: what it is for, how it goes, how many agents are done, run or failed, its tokens, and the same for each phase, also for those that have not begun. Once it ended there is a bar for each phase, the result, the log, and the error when it failed. The page is there at once. In a session with thousands of agents those of the workflow come first, and the list says so while the others are still being read.
- The list beside it has only its phases and agents then. A click on a phase goes to it in the list, a click on an agent shows that agent, and a click on the name of the workflow over the list brings the overview back. **All agents** leads to the whole list.
- What it is for and its phases come from the start of its script, which is only read and never run. When that is nowhere to be found, the page shows what its agents do.

## One session: Changed files

**Changed files** is a button in the terminal header, and an entry in the right-click menu of a session. It lists the files the session and its agents changed or read with the file tools, and leads from a change to its place in the message history.

- When a turn ends that changed files, the header says how many, also when it was interrupted. A click lists them, and **Review** opens them in the Changes view, where they are committed too. For a folder of a project made by hand that is the Git tab of the project, for any other the page **Changes**.
- When another running session changed one of the same files in the last hour, the header says so.
- **Have it reviewed by…**, in that list, puts the changed files at the prompt of another session, or into the field for a new one, with the request to say what is wrong and to change nothing. You read it, change it and send it. It names all of them, some hundred; when there are more, it says how many.
- Files changed by a shell command are not seen.

## One session: what it left behind

**Work of this session**, behind **…** in the terminal header, under **More** in the menu of a session and in the quick switcher, opens one page about a session, also about one that has ended: its commits, files and branches, its pull requests, open tasks and agents, and what it said last.

- The line at the top says whether any of its work is only on this computer: files not committed, commits not pushed, files in no repository. "Pushed" is what the last fetch or push from this computer knew; the page asks no server.
- Each repository or worktree has its commits, the files the session changed that are not committed yet, and its branches that are not merged. A click on a file opens its diff in the Changes view.
- A commit counts as the session's when git answered the session with it, or when you are its author and it was written while the session worked. When another session worked there at the same time, the page says that it may be of that one.
- Time in which the session waited for you is not in the time it worked.
- **Copy as text** puts the page on the clipboard as short Markdown, for a stand-up or a handoff.

Files changed by a shell command are only counted, since nothing says whose they are. Whether a pull request is merged is not known.

## All folders: the page Changes

The **Changes** icon over the list, or **Open Changes** in the quick switcher, shows everything that is not committed. The list has a heading for each folder or worktree with changes, the one changed last on top, with its files below and beside each file the session that changed it, where that is known. A click on a file or a folder opens it beside the list, in the view that the next part describes.

- Looked at are the Git repositories of the folders with a session in the last 30 days, with their worktrees. A folder where everything is committed is not in the list. Two folders of one repository are one heading. A worktree that has lost its `.git` is not in the list, and nothing can be staged, committed, discarded, merged or pushed from it: Git would do it to the folder around it. `git worktree repair` in a terminal, in the main folder of the repository, brings it back. If it is meant to be a plain folder now, `git worktree prune` there makes Git forget the worktree. The same is true of a repository inside another one that has lost its `.git`. When such a folder is in a project and is meant to be a part of the outer repository now, remove it from the project and add it again. A worktree on another network share is not looked at.
- What you stage, commit or discard is in the folder whose name and path stand at the top. Each folder keeps its own commit message until you commit.
- The folders are looked at when the page opens, with **Refresh** (`F5`), and where a session changes a file while the page is open. The order on screen stays until you open the page again: what is new comes last, and nothing goes or is pushed down while the pointer moves over the list.
- The search field finds folders, branches, files and sessions.
- A folder on a drive that does not answer is named below the list, and the others do not wait for it.
- The page of a project has **Changes** beside **Git history** when something in its repository is not committed.

## A whole repository: Changes

The Git tab of a project has three views, **Changes**, **History** and **Worktrees**. **Changes** shows the branch, the changed files and their diffs: in the colors of the language. **⋯** above them has how they are shown: **One file** or **All files** below each other, **Inline** or **Side by side**. **Refresh** (`F5`) is behind the **⋯** of all three views; what changes on disk is read by itself. A changed picture is shown before and after, with its sizes.

- `N` and `P` go to the next and previous change. `O`, or a click on a line number, opens the file there.
- **Edit**, `E` or a double click on a line makes the diff an editor at that line, with the text of the last commit beside or above it. `Ctrl+S` saves; `Esc` or **Done** goes back to the same place. When a session has written the file meanwhile, nothing is overwritten and a bar asks what to do.
- **Take back**, the arrow at the right of a change, or `T`, gives the file the lines it had before that change. **Undo** in the status bar puts the change back. What is staged stays as it is. A new file, one that is deleted, binary or a link, and a repository without a commit have no such buttons.
- **Wrap lines** off, behind the same **⋯**, keeps each line on one line. `N` and `P` then also move sideways to what changed in it.
- **Put at the prompt of** a session, with a right-click on a line or on selected lines, or in the **⋯** of the file, puts the file and the numbers of those lines at the prompt of the session that changed it. Write there what is wrong and send it. When several sessions changed the file, you choose one. One that does not run is started for it. From the **⋯** it takes the lines you selected, clicked or went to with `N`.
- `R` marks a file as reviewed. The mark goes when the file changes again, and when Switchboard ends.
- Each file names the session that changed it last since its last commit, and how many more did. A click opens the session. This comes from what the sessions reported, so a file changed by a shell command names none.
- **By session**, there too, groups the list by session, **By folder** shows it as a tree of folders. When you come from the **Changed files** of a session, only its changes are shown.
- **Stage** and **Unstage**, or `S`, put a file into the index or take it out again; **Stage all** and **Unstage all** do it for the files in the list. A file with a conflict is left to you. While another Git command changes the repository, nothing is done.

- **Commit**, below the list, commits what is staged. `Ctrl+Enter` in the message does the same. Your hooks and your signing run as in a terminal, and **Stop** ends them. When one refuses, you see what it printed. If the index is not what the list showed, nothing is committed.
- A message you have not committed stays, also after a restart.
- **Amend the last commit** is there while no remote branch has that commit.
- **Discard changes…** is in the menu of a file: a right-click, or `⋯` beside its diff. **Open file**, **Open outside Switchboard…**, **Copy path** and, for a new file, **Add to .gitignore** are there too. Select several files with `Ctrl`+click or `Shift`+click. A changed file goes back to what is staged, or else to the last commit; a new file goes to the recycle bin. What a changed file held goes to the recycle bin first. If the bin does not take it, nothing is discarded.

A few things need a terminal, or Claude: a key that asks for a passphrase, a merge or rebase in progress, and a repository that sets up a filter of its own together with a hook that runs before a commit.

Looking changes nothing in the repository. Staging, committing, discarding and merging do, making and removing worktrees does, and so do **Add to .gitignore**, saving a file you edited, and **Take back**. Switchboard never pulls. It fetches only when you press **Fetch**, and pushes only the branch you make a pull request for.

## The commits: History

**History** is another view of the Git tab, and **Git history** is behind **…** in the terminal header. It shows the commit graph, the files of a commit and their diffs. `Ctrl`+click (`Cmd`+click) a second commit to compare two. **⋯** says whether the names of remote branches and tags are shown.

## Many folders of one repository: Worktrees

**Worktrees**, in the Git tab of a project, lists the worktrees of the repository: the branch, the last commit, the sessions in each, how many files are not committed, and how many commits are on no other branch and not pushed. What is not said of one is not so. From each you can start a session, see its changes or merge it. **⋯** or a right-click has the rest: its path to copy, a terminal, its folder, **Size on disk** and **Remove…**.

- **Remove…** deletes the folder of one with `git worktree remove`, after a question. The branch always stays. A worktree cannot be removed while a session or a task runs in it, while it is locked, has files that are not committed or not tracked, holds commits that are on no branch or tag, is in the middle of a merge, a rebase or a series of cherry-picks, has submodules, or has another repository, another worktree, a mounted disk or a link that leads out of it. A scheduled task that starts in it has to be turned off first. The answer to **Remove…** says which it is.
- Files that Git ignores, such as `.env` or `node_modules`, are deleted with the folder. The question names them, those that nobody can make again first.
- Commits that only the history of that folder still has, such as one made on no branch before you changed to another, go with it too. The question names them.
- It stays, too, while text that you typed into one of its files in Switchboard is not saved.
- The folder does not go to the recycle bin. You can still read the conversations of the sessions that worked in it, but they can go on only when there is a folder at the same path again.
- **Remove worktree…** in the menu of a worktree in the list of sessions does the same, also for a folder in no project. A session that rests in it at an empty prompt is stopped first: the question names it, and it is stopped only when nothing else is against removing the worktree. One that works, asks something, has text at its prompt, or is not open in this window keeps the worktree, and the answer says which it is.
- **Clean up…**, behind the **⋯** above the list, lists those that can go and whose branch is merged into the main one. Nothing is chosen at first. A branch that was squashed into the main one does not count as merged.
- **New worktree…** makes a new branch and its folder, and starts a session in it.

Nothing is removed unless you ask for it.

## Several attempts at one task

**Several attempts…** is behind **New session** in the menu of a folder, behind its **+**, in the menu beside the **+** above the list, and in the quick switcher. Type the task, choose the folder, the branch to start from and how many sessions try it (2 to 4), and for each a model and an effort if it is to be another than the usual. Each gets a worktree and a branch, `fix-the-login-1` and so on. Files that are not committed in the folder are not in them; the dialog says how many there are.

The sessions stand at the top of the list under the name of the task, with what each does now, until you decide. **Compare** opens a page with a column for each: its state, how long it worked, tokens, commits, files, and its last answer. Below are the files, those that several of them changed first. Choose one to see its diffs beside each other. They count from the commit the attempts began at, committed or not. The page is read when it opens, when a session of it has finished a turn, and with **Read again**.

**Keep this one…** asks, stops the others, and then offers to remove their worktrees, with the checks of the Worktrees view: one with files that are not committed stays. When none of them can go, a line says why instead. Then the one you keep is on screen. Branches always stay. The one you keep is an ordinary session from then on. Merge its branch when you want to; the app does not.

**Take the group apart** in the menu of the group ends it without stopping anything.

## Bringing the work together: Merge into…

**Merge into…** is at each worktree in the Worktrees view, and in the menu of a worktree in the list of sessions. The main branch is chosen first. It takes Git 2.38 or newer.

- Before anything is done you see the commits, the files with + and −, and whether the branch fits. This look changes nothing in the repository. **Add a branch…** takes more branches along, in the order you give them, and says which one does not fit with which. One that does not fit is left out.
- For several, choose them in the Worktrees view and press **Merge…**, which is above the list then and says how many. The same dialog opens with all of them, in the order of the list; the arrows change it. They are merged one after the other. If one fails, or you press **Stop**, the rest is not tried. At the end each branch has a line: merged, not merged, not tried, or left out and why.
- You choose between a merge commit, whose message you can edit, and a fast-forward where that is possible. Several branches get a merge commit each.
- Where the target is checked out, the merge runs in that folder. Your hooks and your signing run as in a terminal, and **Stop** ends them. Nothing is merged while that folder has files that are not committed, while a session or a task works in it, or when a file that Git ignores would be written over. A session that rests at its prompt is not in the way. Switchboard cannot see what you do in a plain terminal there.
- Where the target is checked out nowhere, no file on disk changes. Your signing is used, but the hooks do not run.
- When a merge fails, for example because a hook refuses, the folder is put back as it was. If a hook had written into the files, its text is in the stash. Of several branches, those merged before stay merged.
- **Ask a session**, at a branch that does not fit, opens the session of its worktree, or a new one, and puts a message at the prompt: which branch to merge, and the files to solve. You read it and send it.
- **Undo** moves the target back. It is there until the target has another commit, a remote branch has the merge, or Switchboard ends.
- Afterwards you are offered to remove the worktree, with the same checks as **Remove…**.

A merge never pushes, pulls or fetches, and touches no branch but the one you merge into.

## Staying up to date: Bring in main…

While your sessions work, the main branch goes on. Switchboard says how many commits a branch is behind, once it is, and when this computer last fetched: in the Worktrees view, under **Changes** in the Git tab, in **Work of this session**, and in the dialog that makes a pull request. The main branch of `origin` counts; without one, the local main branch.

- Nothing is fetched by itself. **Fetch** is behind the **⋯** of **Changes** and **Worktrees**, with the time of the last one. It asks `origin` what is new, and changes no file and no branch of yours, also where the settings of the repository would have it do that. A bare clone or a mirror keeps no branches of `origin` beside its own, so there it fetches nothing and says so. It says when there is no answer or the sign-in is refused. It cannot ask for a password; a terminal can.
- **Bring in main…** is beside the number of commits, and behind **More** in the menu of a session whose branch is behind. It is **Merge into…** the other way round: the commits, the files, whether it fits, and **Undo** afterwards. A branch with commits of its own gets a merge commit, any other moves on without one. Nothing is rebased and nothing is pushed. There is no **Undo** for the main branch itself, which is then where `origin` is.
- While a session works in the folder, or files there are not committed, nothing is merged. **Ask the session to do it** puts a message into its next messages, and it goes when no turn runs. When files would have a conflict, **Ask the session to solve it** names them in the message. When the session does not run, the list is paused until you open it and press **Go on**.
- For several, choose them in the Worktrees view, or **Choose all**, then press the button that is beside it then and says into how many main is brought. They are done one after the other. Those that do not fit are left as they are and named at the end. **Undo** is above the list.

## Making a pull request

**Make a pull request…** is in the Git tab of a project, under **Changes**, and behind **More** in the menu of a session. It is there when the remote `origin` is on github.com and the branch is not the main one and has commits that the main one does not. It takes [gh](https://cli.github.com), the program of GitHub, signed in with `gh auth login`.

- The dialog shows the title and the text, the branch it goes into, and the commits. One commit gives its message, several give a list. The template of the repository is added below. You can change all of it, and make it a draft.
- When the branch, or some of its commits, are not on GitHub yet, the dialog says that they are pushed first. The hooks of the repository run then, and **Stop** or `Esc` ends the push, and so does closing the window. Nothing is pushed with force. Nothing is pushed or made before you press the button.
- It goes into the repository of `origin`, also when that is a fork. The dialog names the one Git really pushes to. When a session changes `origin` or adds commits while the dialog is open, nothing goes: you see the new state first.
- The session has the new pull request in its row, its menu and the terminal header at once. When there was one for the branch already, you see that one.
- When something fails, the dialog says what was done before it, such as a branch that was pushed without a pull request, or that nobody can know whether GitHub has it.

## Pull requests: their state

This is off at first: turn on **State of pull requests** in **Global settings**. The row of a session, its menu and the terminal header then say whether its pull requests on GitHub are open or merged, what their checks say, and how many comments are new.

When checks failed, **Ask the session to repair it** puts a message at its prompt; you send it. **Show the log**, below it, shows what the failed steps printed, for checks that run in GitHub Actions. **Ask the session to repair it** there puts the part around the failure into the message, marked as output of a program. Only github.com is asked, through [gh](https://cli.github.com), the program of GitHub, with your own sign-in.

The Worktrees view shows the pull request of a branch beside its name, also when the session that opened it has ended. A click opens it in the browser. GitHub is not asked for this: it is what was seen last, with the time when that is long ago. The app looks only at the pull requests of sessions you have on screen, so one whose session is deleted keeps its last state.

- With **State of pull requests** off there is only the number.
- “Other commits here since”, at one that is merged or closed, means that the branch has moved on: look before you remove the worktree.
- One whose branch the app has not learned yet is shown when a session in that folder opened it. Rest the pointer on it, and it says so.
