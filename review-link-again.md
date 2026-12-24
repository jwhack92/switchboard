# Job: review of claude/link-again, and join it with the next version

Start your branch `claude/review-link-again` from `origin/claude/link-again` and merge `origin/integ/features-later` into it (keep both sides in docs/development.md, public/help-news.js, scripts/smoke/run.js).

The three commits of claude/link-again came from another session. Do not trust their messages. They add "Connect again" to the terminal header: the app types `/mcp reconnect ide` into a session whose Claude Code lost its connection after a restart of the app, by the same queue that types `/model` and `/effort` (message-all.js). With a setting that is off at first it does so by itself.

Typing into a session that somebody works in is the danger. Try to break it:
- a draft at the prompt, half a line typed at the very moment, a question or a permission dialog, a menu such as /model that is open, a turn that starts between the look and the typing, Escape twice;
- a session that is on screen in another window, one that moves to another window, /clear (a new session id), a session that ends or is stopped while the line waits, one in a grid, one that was archived;
- an app that restarts twice in a row; the first commit (a silent session can be typed into): can a screen that is really behind now be taken for one that is not?
- the button: hidden attribute against the CSS of .mcp-toggle, keyboard, screen reader, both looks, a narrow header, what it says in each state, and that it never moves other buttons under the pointer without a reason;
- the setting on with 12 sessions at once: does each get the line once and only once, and none twice after a second restart of the same session where it is not wanted?
- a Claude Code that does not know `/mcp reconnect`: what would the user see, and does the line go to the model as a message (that would cost usage)? Say what the code does about it and what you cannot know.

Repair what is really wrong, each with a test that fails before, in commits of their own. Leave matters of taste. Then the whole node suite and `node scripts/smoke/run.js --link-again` (see how it is started in run.js) and `--keep`, on a screen of xvfb. Push your branch.

Report: what you tried, what was wrong (file:line), what you repaired, what is left, results of the runs, and whether the setting could be on from the start, with your reasons.
