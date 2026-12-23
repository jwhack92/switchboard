// The clipboard for main.js, with a copy that fails reported as a failure.
//
// While another program holds the Windows clipboard (a clipboard manager, a
// remote desktop), Electron's writeText reports success and writes nothing. So
// on Windows the text is read back; one that is not there is written once more
// after a moment, and then it is an error.
//
// Not read back elsewhere: Wayland hands out the clipboard only to a focused
// window, and macOS may ask the user before a program reads it.

const RETRY_MS = 150;
const sameText = (a, b) => String(a).replace(/\r\n/g, '\n') === String(b).replace(/\r\n/g, '\n');

function checkedClipboard(clipboard, { platform = process.platform, wait = (ms) => new Promise(r => setTimeout(r, ms)) } = {}) {
  // Awaited: writeText and readText answer at once in Electron 41 and with a promise in 44.
  async function arrives(text) {
    await clipboard.writeText(text);
    return platform !== 'win32' || sameText(await clipboard.readText(), text);
  }
  let writes = 0;
  return {
    async writeText(text) {
      const write = ++writes;
      if (await arrives(text)) return;
      await wait(RETRY_MS);
      // A newer copy has started: a second try would put this older text over it.
      if (write !== writes) return;
      if (!await arrives(text)) throw new Error('The clipboard was not written: another program is using it.');
    },
  };
}

module.exports = { checkedClipboard };
