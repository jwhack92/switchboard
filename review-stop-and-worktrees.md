# Job: the new Stop and the new worktree entries touch a user's work

Start from `origin/integ/features-next`. Your branch: claude/review-stop-and-worktrees.

Two things came in yesterday that act on real work: `01e8da56` "the question before a working session is stopped offers Only this turn" (it sends Claude Code's Escape) and `8d9d8716` "merge and remove from the list, also for those the app makes itself" (it removes worktree folders and stops a session that rests at an empty prompt first). Read both commits and the code they touch. Assume each guarantee is broken somewhere and prove it in the real app under xvfb, with real repositories:

- **Only this turn**: what reaches a session that is NOT Claude Code (a plain terminal, a shell, a program that reads keys itself); a session whose turn has just ended; one that waits for a permission; one that is being handed over to another window; two windows pressing at once; the text at the prompt afterwards. Nothing may be typed that the user did not ask for, and nothing may reach a session that asked a question.
- **A session that is stopped so that a worktree can go**: which sessions count as "at rest"; one that is working again a moment later; one that has unsaved text in the editor; one whose program ignores the stop; a session in another window; a session that is pinned. The user must learn what was stopped, and nothing may be stopped where the removal then fails.
- **Remove worktree**: a folder with files that are not committed, with files no git knows, with its own worktrees inside, on another drive, held open by another program, with a path over 260 characters; a worktree whose branch is checked out twice; one that a scheduled task is about to use. Nothing of the user may be deleted without being named first, and a failure says what is left.
- **The list**: worktrees that the app made itself and ones made by hand, the same name in two repositories, one whose folder is gone, 60 of them.

Repair what is real at its cause, test first. Then read the two questions as somebody who has not seen them before: is it clear what will be stopped, what will be deleted, and what cannot be undone? Report what you could not break, too.
