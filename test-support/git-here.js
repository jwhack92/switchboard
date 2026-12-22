'use strict';
// Runs git from the test's own thread. Require it before anything that loads git.js.
//
// The app starts git on a worker thread (git-off-main.js), which has timers of its
// own: heldTimers (git-repo.js) cannot hold the time limits there.
// test/git-off-main.test.js is about the worker itself.

require('../git-off-main').runGit = require('../git-child').runGit;
