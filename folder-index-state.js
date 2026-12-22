const fs = require('fs');
const path = require('path');

const AHEAD_MS = 24 * 60 * 60 * 1000;

/**
 * A time that can be compared. One from more than a day ahead was made while the clock was wrong,
 * and would pass for the newest one until that day: it counts as very old. Not as 0, which is none.
 */
const notAhead = (ms) => (ms > Date.now() + AHEAD_MS ? 1 : ms);

function getFolderIndexMtimeMs(folderPath) {
  let indexMtimeMs = 0;

  try {
    indexMtimeMs = notAhead(fs.statSync(folderPath).mtimeMs);
  } catch {
    return 0;
  }

  try {
    // Session files are appended in place, which updates the file mtime but
    // often leaves the containing directory mtime unchanged.
    const entries = fs.readdirSync(folderPath, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      try {
        const fileMtimeMs = notAhead(fs.statSync(path.join(folderPath, entry.name)).mtimeMs);
        if (fileMtimeMs > indexMtimeMs) indexMtimeMs = fileMtimeMs;
      } catch {}
    }
  } catch {}

  return indexMtimeMs;
}

module.exports = { getFolderIndexMtimeMs, notAhead };
