// file-names.js: which names a file or folder can have. The page says it while
// the name is typed (file-by-hand.js), and main asks again before it writes
// (file-by-hand.js of the main process).
(function (root) {
  // Windows keeps these for devices, with any ending too: aux.txt.
  const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i;
  const MAX = 255;

  /**
   * What is wrong with a name, as `{ text }`, or null. `soon`: it may be right
   * with the next letter ("notes." on the way to "notes.md").
   */
  function nameProblem(name, platform) {
    if (typeof name !== 'string' || !name.trim()) return { text: 'Type a name.', soon: true };
    if (name === '.' || name === '..') return { text: 'This name means a folder itself.', soon: true };
    if (/[/\\]/.test(name)) return { text: 'A name cannot have / or \\ in it.' };
    if (/[\x00-\x1f\x7f]/.test(name)) return { text: 'A name cannot have line breaks or control characters in it.' };
    if (platform === 'win32') {
      const [bad] = name.match(/[<>:"|?*]/) || [];
      if (bad) return { text: `Windows does not allow ${bad} in a name.` };
      const [device] = name.match(DEVICE) ? name.split('.') : [];
      if (device) return { text: `Windows keeps the name ${device.trim()} for itself.`, soon: true };
      if (/[. ]$/.test(name)) return { text: 'On Windows a name cannot end with a dot or a space.', soon: true };
    }
    // Linux counts bytes, the others count as JavaScript does.
    const length = platform === 'linux' ? new TextEncoder().encode(name).length : name.length;
    if (length > MAX) return { text: 'This name is too long.' };
    return null;
  }

  const api = { nameProblem };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FileNames = api;
})(typeof window !== 'undefined' ? window : globalThis);
