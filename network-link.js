'use strict';
// network-link.js: whether a link on the way to a file leads to another computer.
//
// To ask Windows about a path on a share is to sign in to its server, and can take half a
// minute. A repository can have links that somebody else made. So the links are read one
// after the other, and what is behind one that names a server is never asked for.
// On other systems a link cannot name one.

const fs = require('fs');
const path = require('path');

const LINKS = 40; // one after the other: more go round

/** \\server\share, and \\?\ or \\.\ before anything but a drive or a volume of this computer. */
const isNetwork = (at) => /^[\\/]{2}(?![?.][\\/](?:[a-z]:|volume\{))/i.test(at);
const shareOf = (at) => path.win32.parse(path.win32.resolve(at)).root.toLowerCase();

/** root: a real path, which is not looked at. A link that stays on the share the root is on is none. */
function leadsToNetwork(root, relative, { platform = process.platform, readlink = fs.readlinkSync } = {}) {
  if (platform !== 'win32') return false;
  const paths = path.win32;
  const namesIn = (part) => part.split(/[\\/]+/).filter(Boolean);
  const home = isNetwork(root) ? shareOf(root) : null;
  let at = root;
  const left = namesIn(relative);
  for (let links = 0; left.length;) {
    at = paths.join(at, left.shift());
    let to;
    try { to = readlink(at); } catch { continue; } // no link, or nothing there
    if (++links > LINKS) return true;
    if (isNetwork(to) && shareOf(to) !== home) return true;
    const full = paths.resolve(paths.dirname(at), to);
    at = paths.parse(full).root;
    left.unshift(...namesIn(full.slice(at.length)));
  }
  return false;
}

module.exports = { leadsToNetwork };
