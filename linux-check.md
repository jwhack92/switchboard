# linux-check: the preview on Linux, because GitHub does not check it at the moment

Take `origin/integ/features-next` as it is when you start and note the commit. GitHub's checks do not run for it, so you are the only one who sees it on Linux.

1. The whole test suite, twice: at the normal number of parallel files, and with twice as many as there are processors. A test that fails only in the second is one that depends on speed: repair the test so that it does not, without a longer wait where an event can be waited for.
2. `npm run smoke -- --all` under xvfb, in lanes side by side as docs/development.md says, and --keep and --stays-old three times each.
3. The same with a small screen (1024 by 768), which the check on GitHub has.

For each failure decide by reading and by a second run whether the app or the check is wrong, and repair it: the app with a test that fails without the repair. Do not make a check weaker to get it green. If all is good, look at what the checks do not reach on Linux: a Wayland session, a desktop without a notification area, a home folder with spaces and with other letters, a locale without UTF-8. Say in the report the commit, the numbers of each run, and each failure with its reason, also those that came only once.
