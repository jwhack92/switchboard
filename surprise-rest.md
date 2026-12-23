# surprise-rest: every click does what a person expects (all that was not looked at yet)

Start from `origin/integ/features-next` as it is when you start.

The user wrote today: "When I expand a project, why does it move me down to the older session tab? It is so confusing", and an hour later: "the info i see when hovering a session isn't useful, and it covers the terminal". Both were built on purpose and passed every test, because nobody had asked "would someone expect this?". Four runs asked it since, for the Projects page, terminals and tabs, files and search, and the session list, and found about thirty more. Do not go over those again. Yours is what is left: starting a session (start box, start sets, the + button, continue, fork, worktree for a new one), Message all, saved prompts, next messages, the box "Needs you", the Agents page and the page of a session's work, Schedules, Stats and usage, Knowledge with its notes, graph and search, the message history, voice, the tray icon and notifications of the system, the questions before stopping, quitting and deleting.

Way: 
1. Read the code and list EVERY thing that can be clicked, double clicked, right clicked, dragged or reached by a key in this area. For each write in one line, before you look at what it does: what does someone who has never read the documentation expect from its look and its words? Then what really happens. Use the real app under xvfb and look at the screenshots yourself.
2. A surprise is: the view or the scroll place changes without being asked; something opens somewhere else than where it was clicked; the same gesture does different things in two places that look alike; a thing that looks like a button is none, or the other way round; an arrow that does not open what is under it; Escape or a second click does not undo the first; words that name something other than what comes; a change that is not seen because it happens out of view; a click that seems to do nothing.
3. Repair the surprises, worst first: what happens daily to someone with 60 projects and 20 sessions in three windows counts most. The smallest change that makes it as expected. Do not add buttons, settings or explanations to make up for a surprise: change the behavior. If a surprise was decided on purpose, look in git log for the reason, and keep what the reason protects.
4. For each repair a test that fails without it.

In the report: the table of all surprises (what is expected, what happened, what happens now), also those you left and why, and before and after pictures by name. Say how many things you went through.

What opens by itself, moves by itself or lies over a terminal without being asked is a surprise too. Not yours, because others change them now: quitting and the answers of a slow git (claude/busy-computer).
