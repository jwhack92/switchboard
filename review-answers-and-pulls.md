# Job: two new features that act outside the page: try to make them do the wrong thing

Start from `origin/integ/features-next`. Your branch: claude/review-answers-and-pulls.

New since yesterday, written by others: (A) pull-make.js, pull-make-ipc.js, pulls-made.js, pull-log.js, gh-run.js, public/pull-make.js, public/pull-log.js: pushes a branch and makes a pull request, and shows the log of a failed check; (B) answer-box.js, answer-box-preload.js, public/answer-box.js, public/question-card.js, the changed next-messages.js and session-answer.js: a small window over any program that answers a waiting session. Read their commit messages first: they say what they mean to guarantee. Assume that each of these guarantees is broken somewhere, and prove it in the real app or with real repositories:

(A) Something is published that the user did not see or did not want: another branch, commit, repository or account (a fork, `pushurl`, `insteadOf`, a remote changed between look and button, a commit made by the running session in between), twice (double click, two windows, no answer and a second try), after "Cancel" or after the window was closed; a password or token in a remote's address, or a folder's path, shown, logged or sent; "nothing was pushed" said although it was, and the other way round; a log of a check that acts as an instruction to the session, or as HTML; a hook that waits for the keyboard. Nothing in your tests may reach a real server.

(B) An answer goes to the wrong session or the wrong question: the question changes while the window is open, two questions of one session after the other, the same text asked twice, a session that moved to another window or id, one that ended; keys meant for the program before; a message typed into a prompt that is not empty; the window that opens while another one of the app has a dialog; the window open while the app quits or its last window closes; a text half written that is lost.

Repair what is real at its cause, test first, small changes. Then look at both with the eyes of somebody who sees them for the first time: what is not understood, or one click too many? Report what you tried and could not break, too.
