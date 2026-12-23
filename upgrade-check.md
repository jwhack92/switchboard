# upgrade-check: from the version in use to the next one, and back

Start from `origin/integ/features-next`. The user runs commit 4184f0d5 (`origin/integ/features`) every day and gets this line tomorrow: git merge --ff-only, npm install, npm start on his data folder. Prove that nothing of his is lost, in the real app with the stand-in for claude, never with real data.

1. With 4184f0d5 make a data folder like his: 1,500 sessions and 60 projects, 20 of them open in three windows, 800,000 rows of token use, groups, labels, colors, stars, archived and set aside sessions, saved prompts, next messages that wait (one list paused), schedules (one due during the change), start sets, own keys, changed settings, notes, copies of pinned sessions, an unsent text at a prompt, text of terminals kept for a restart. Close it in the usual way, once by killing all its processes, and once with sessions that go on without the app.
2. Start the new version on it, three times one after the other. Compare everything with what was there before: by the database, and by what is on screen. The databases get smaller in the background and at the first two closes: kill the app at ten moments during that. How long do the start and the first close take, how much disk is needed meanwhile, and what happens when it is not there?
3. Go back to 4184f0d5 on the folder the new version has used, then forward again. What is lost, does it start, does it say anything? docs/upgrade.md must say exactly that.
4. The same from 4184f0d5 to `origin/integ/features-after`, shorter.
5. npm install over the older node_modules: is a package missing or built for another version? What does the app say when someone forgets npm install?

Repair what you find on your branch, each with a test. The most serious first, at the top of the report.
