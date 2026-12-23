# faster-tests-2: the slowest tests in a fraction of the time, with every case still there

Base: origin/integ/features-later (`git checkout -b <your branch> origin/integ/features-later`). Merge it again before you finish.
test/session-handover.test.js takes one to two minutes: "a crash, whenever the page has told of its terminal before" makes about 330 pages one after the other, four a second, and with the limit of 120 s for a test it fails on a slow Windows computer.
1. Measure all test files and all single tests (--test-reporter=tap has duration_ms), three times, and take the fifteen slowest. Say what each waits for: a profile (--cpu-prof), not a guess.
2. Make them faster where the time goes: a page of test-support/carried-terminals.js that is made once and emptied, scripts read and compiled once (vm.Script), a state taken from the case before instead of played again, timers of the test's own, no real waits, git repositories made once and copied. Files that take long because of many cases may be divided, so that the runner spreads them.
3. NO case, order, assertion or size goes away. Prove it: count the cases before and after, and for each file that you change undo one repair it is there for (git log says which) and show that it still fails.
4. Nothing in the app changes for the tests' sake.
Goal: no single test above 10 s here, the whole suite in half the time. Whole suite before each push, twice at the end. Say what it took before and after.
