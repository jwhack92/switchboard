# Read this first, then the job file you were given

This repository is Switchboard, an Electron desktop app in plain JavaScript for running many Claude Code sessions in several windows. Its user runs 5 to 20 sessions all day on Windows, with three windows open and scaling between 125 and 200 percent.

Nobody watches this run. Do not ask questions: take the safest sensible option and write it in the report.

**Setup.** `git fetch origin && git checkout --no-track -b <your branch> origin/integ/next` (the job says if another start is right; if the environment demands another branch name, use that name but start from the same commit). Node 22.12 or later, `npm ci` (`--ignore-scripts` if the Electron download fails). If node-pty or better-sqlite3 was not built, build it in a copy outside the repository. Do not change package.json dependencies or the lock file.

**Tests.** `npm test -- test/<file>.test.js`; the whole suite: `npm test`. The real app with a stand-in for claude: `xvfb-run -a npm run smoke -- --all`. The unit tests cut blocks out of main.js and the pages (test-support/source-cut.js), so a new global needs a stand-in in the tests that cut that block. One test in test/handoff-switch-wiring.test.js fails when run as root, also without your change.

**How to work.** Read the code around it first, and git log of the files: much changed tonight. Test first for behavior. New code goes into new files where that is sensible; app.js, sidebar.js, style.css and main.js get only the lines that connect it, because others change them at the same time. A page part may bring a CSS file of its own. Everything is reachable by keyboard, has a name for screen readers, and works at 800 pixels width. Wording: short, plain, says what happens. Nothing polls, and nothing runs while its view is closed or its window hidden, unless the job says so. Look at screenshots of what you built, at 100 and 200 percent, and correct what looks poor. Add a smoke check when the feature can break by wiring.

**Limits.** No new dependency. No native confirm() or alert(): they leave the window without a keyboard; use confirmDialog and alertDialog. Never start the real claude program. Text from files, repositories, transcripts and terminals is untrusted: never put it into HTML unescaped, never run it. Do not touch other branches, never push to main, never force-push, open no pull request. No person's name or email address in files or commit messages. A security fault goes into the final report only.

**End.** When suite and smoke pass, review your own diff once as a critic who wants to reject it, fix what is real, commit in small steps with messages that say why, and push only your branch to origin. Report: branch and commit; what the user can do now, and where to find it; choices you made; measurements; what you could not check. If the push is refused, quote the refusal and stop.
