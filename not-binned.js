'use strict';

/**
 * Why the recycle bin did not take something. Electron says on Windows "Operation was aborted" of a file that
 * another program holds, and "Failed to perform delete operation" of a folder in use and of a share, which has no bin.
 */
function whyNotBinned(err) {
  const text = err.message || 'The system refused it.';
  return /aborted|perform delete/i.test(text) ? 'Another program may have it open, or its drive has no recycle bin.' : text;
}

module.exports = { whyNotBinned };
