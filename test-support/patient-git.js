'use strict';
// patient-git.js: git gets twenty times its time. The limits of the app (five
// seconds for a look at the config, six for the status of the History) are
// there for its user. A busy Windows runner needs longer now and then, and then
// a test about something else failed. The limits themselves: git-child.test.js,
// git-program.test.js and git-filters.test.js.
//
// Loaded before anything that loads git.js, and after git-here.js where both are.

const TIMES = 20;
if (require.cache[require.resolve('../git')]) throw new Error('patient-git.js has to be loaded before git.js');
const starter = require('../git-off-main');
const { runGit } = starter;
starter.runGit = (file, args, options, ...rest) => runGit(file, args, { ...options, timeout: options.timeout * TIMES }, ...rest);

module.exports = { TIMES };
