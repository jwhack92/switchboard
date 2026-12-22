'use strict';

/**
 * Whether a file is only online (OneDrive, iCloud), by its fs.Stats: it has a size and takes no
 * space on the disk. A read would fetch it. Files up to 4 KB can take none too when they are here.
 */
const isOnlineOnly = (stat) => stat.blocks === 0 && stat.size > 4096;

module.exports = { isOnlineOnly };
