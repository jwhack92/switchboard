# review-surprise-rest: a fresh look at the last search for surprising clicks

Start from `origin/integ/features-after`, which has the 8 commits of claude/surprise-rest (`git log --no-merges origin/integ/features-next..origin/claude/surprise-rest`) together with claude/busy-computer and its review. One author made and tested them in 50 minutes. Try to break them:
1. Boxes that stay open after a double click, and drags that end beside a box: can a box now fail to close, or need two clicks, by mouse, touch pad or Escape? Two boxes over each other.
2. Escape asks before typed text goes: does it ask when nothing was changed, twice, or for text that is kept anyway? Is there a way out that loses the text without a question (a click beside the box, another box that opens, the window closed, a reload)? Does the question lose the keyboard?
3. A click on a saved prompt puts it into the session at once: can it reach the wrong session, a session that asks something at that moment, or a prompt that has text already? Never may anything be sent unasked.
4. The name in Needs you leads to its session: in another window, one that has ended, in the grid.
5. Everything the two others changed at the same time: the question in a box of the system when quitting, a paused list of next messages, late answers of git.
6. The words: read each new text on screen as someone who sees it for the first time.

Repair what you can show, each with a test that fails without it; the smallest change. Say what you attacked that held. Suite and `npm run smoke -- --all` at the end.
