'use strict';
// git-here.js: git runs on the thread of the test and not on a worker, so that
// the test can hold its timers and count its processes. Loaded before anything
// that loads git.js. The worker itself: test/git-off-main.test.js.

require('../git-off-main').runGit = require('../git-child').runGit;
