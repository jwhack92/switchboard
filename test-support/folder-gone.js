'use strict';
// The name fs.watch gives in its 'rename' when the watched folder itself is gone: the whole path
// on Windows (without end, until the watch is closed), its last part on Linux.

const path = require('path');

const goneName = (dir) => (process.platform === 'win32' ? path.toNamespacedPath(path.resolve(dir)) : path.basename(dir));

module.exports = { goneName };
