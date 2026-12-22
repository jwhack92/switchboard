'use strict';
// git-here.js: git.js starts git on this thread, not on the worker thread of
// git-off-main.js. For tests that hold its time limits (heldTimers in
// git-repo.js) or look at the process it starts: both are per thread. Has to be
// loaded before git.js. The worker has a test of its own, git-off-main.test.js.
require('../git-off-main').runGit = require('../git-child').runGit;
