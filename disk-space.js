'use strict';
// disk-space.js: whether a disk the sessions write to has little space left, for the
// status bar, and which session's transcripts take the most of it.
//
// Asked by process-view.js whenever it tells the status bars something, so
// never while no window can be seen. The disks are looked at once in some minutes, the
// transcripts only while their disk is short of space: Claude Code can only write
// "no space left on device" once it is too late.

const fsp = require('fs/promises');
const path = require('path');
const { measure } = require('./session-delete');

const LOOK_EVERY_MS = 5 * 60 * 1000;
const MEASURE_EVERY_MS = 30 * 60 * 1000;
/** Little: less than this, and less than a tenth of a small disk. */
const LOW_BYTES = 5e9;
const LOW_SHARE = 0.10;
/** The hint goes again only a little above the limit, so that it does not come and go. */
const ENOUGH = 1.2;
const FOLDERS_AT_ONCE = 8;

// Looking at another computer can hang for long, and its disk is not the user's to clear.
const isShare = (folder) => /^[\\/]{2}/.test(folder);

/** { bytes, most: { sessionId, bytes } or null } of all transcripts, with their agents'. */
async function measureTranscripts(projectsDir) {
  const sizes = new Map(); // session id -> bytes
  const folders = (await fsp.readdir(projectsDir, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => path.join(projectsDir, entry.name));
  const next = async () => {
    for (let folder = folders.pop(); folder; folder = folders.pop()) {
      for (const entry of await fsp.readdir(folder, { withFileTypes: true }).catch(() => [])) {
        const id = entry.isDirectory() ? entry.name : /^(.+)\.jsonl$/.exec(entry.name)?.[1];
        // "memory" is a folder there too, and belongs to no session.
        if (!id || !/^[0-9a-f]{8}-/i.test(id)) continue;
        sizes.set(id, (sizes.get(id) || 0) + (await measure(path.join(folder, entry.name))).bytes);
      }
    }
  };
  await Promise.all(Array.from({ length: FOLDERS_AT_ONCE }, next));
  let bytes = 0;
  let most = null;
  for (const [sessionId, size] of sizes) {
    bytes += size;
    if (size > (most?.bytes || 0)) most = { sessionId, bytes: size };
  }
  return { bytes, most };
}

/**
 * folders()   the folders the running sessions work in
 * Returns ask(changed): what is known now, at once, { drive, freeBytes, totalBytes, transcripts } or null.
 * changed() is called when a look that this started finds something else.
 * ask.forget(): a session was deleted. It is named no more, and the next ask looks again.
 */
function createDiskLow({ projectsDir, folders, log, platform = process.platform, statfs = fsp.statfs, transcriptsOf = measureTranscripts, now = Date.now }) {
  let low = null;
  let lookedAt = -Infinity;
  let transcripts = null;
  let measuredAt = -Infinity;
  let looking = false;

  const driveOf = (folder) => (platform === 'win32' ? path.win32.parse(folder).root.replace(/\\$/, '').toUpperCase() : '');

  async function spaceOf(folder) {
    try {
      const { bavail, blocks, bsize } = await statfs(folder);
      return blocks ? { folder, drive: driveOf(folder), freeBytes: bavail * bsize, totalBytes: blocks * bsize } : null;
    } catch { return null; } // the folder is gone
  }

  async function look() {
    const spaces = [];
    const asked = new Set();
    for (const folder of [projectsDir, ...folders()]) {
      // On Windows a drive is asked once. Elsewhere a folder does not tell which disk it is on.
      const key = driveOf(folder) || folder;
      if (isShare(folder) || asked.has(key)) continue;
      asked.add(key);
      const space = await spaceOf(folder);
      if (space) spaces.push(space);
    }
    const limit = ({ totalBytes }) => Math.min(LOW_BYTES, totalBytes * LOW_SHARE) * (low ? ENOUGH : 1);
    const found = spaces.filter((space) => space.freeBytes < limit(space)).sort((a, b) => a.freeBytes - b.freeBytes)[0];
    if (!found) { transcripts = null; measuredAt = -Infinity; return null; }
    const [home] = spaces;
    const holdsThem = home.folder === projectsDir && home.drive === found.drive && home.totalBytes === found.totalBytes;
    if (!holdsThem) transcripts = null;
    else if (now() - measuredAt >= MEASURE_EVERY_MS) {
      measuredAt = now();
      transcripts = await transcriptsOf(projectsDir).catch(() => null);
    }
    const { drive, freeBytes, totalBytes } = found;
    return { drive, freeBytes, totalBytes, transcripts };
  }

  function ask(changed) {
    if (!looking && now() - lookedAt >= LOOK_EVERY_MS) {
      looking = true;
      lookedAt = now();
      look().then((next) => {
        const same = JSON.stringify(next) === JSON.stringify(low);
        if (next && !low) log.warn(`[disk] little space left${next.drive ? ` on ${next.drive}` : ''}: ${next.freeBytes} of ${next.totalBytes} bytes`);
        low = next;
        if (!same) changed();
      }).catch((err) => log.warn(`[disk] not looked at: ${err.message}`)).finally(() => { looking = false; });
    }
    return low;
  }

  ask.forget = () => {
    transcripts = null;
    lookedAt = measuredAt = -Infinity;
    if (low) low = { ...low, transcripts: null };
  };
  return ask;
}

module.exports = { createDiskLow, measureTranscripts, LOOK_EVERY_MS, MEASURE_EVERY_MS };
