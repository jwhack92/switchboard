// The first lines of a transcript, read as far as somebody still wants them.
// Loaded by session-transitions.js: a change here needs an app restart.

const fs = require('fs');

const BLOCK = 512 * 1024;
// A message may carry several pasted pictures, each some MB of base64 text.
const MOST = 64 * 1024 * 1024;

/**
 * The lines of a file from its start, empty ones left out, whole however long
 * they are. After each block of 512 KB goOn() is asked whether to read more;
 * without it, or past `most` bytes, the line that was cut off is not given.
 * A last line with no line break is given as it stands: it may be half written.
 */
function* headLines(filePath, goOn, { block = BLOCK, most = MOST } = {}) {
  const fd = fs.openSync(filePath, 'r');
  try {
    let held = []; // the pieces of a line that runs over the end of a block
    let read = 0;
    for (;;) {
      const buf = Buffer.allocUnsafe(block);
      const got = fs.readSync(fd, buf, 0, block, read);
      read += got;
      let from = 0;
      for (let at = buf.indexOf(10); at !== -1 && at < got; at = buf.indexOf(10, from)) {
        const line = Buffer.concat([...held, buf.subarray(from, at)]).toString('utf8');
        held = [];
        from = at + 1;
        if (line) yield line;
      }
      if (from < got) held.push(buf.subarray(from, got));
      if (got < block) {
        if (held.length) yield Buffer.concat(held).toString('utf8');
        return;
      }
      if (read >= most || !goOn()) return;
    }
  } finally {
    fs.closeSync(fd);
  }
}

module.exports = { headLines };
