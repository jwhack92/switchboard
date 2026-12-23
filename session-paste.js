// Pictures and files put into a session: which key Claude Code wants for a
// picture, the file a picture becomes where that key does nothing, and paths
// written the way the program in the terminal reads them.
//
// Nothing here types. The page (public/session-paste.js) gets a key or a text
// and types it, once it has looked at the screen of the session.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { quoteArgForShell, isWslShell, isCmdShell, windowsToWslPath } = require('./shell-profiles');
const { quoteCmdArg } = require('./windows-quote');
const { atPath } = require('./public/at-path');
const { two } = require('./values');

const MAX_PICTURE_BYTES = 50 * 1024 * 1024;
const KEEP_DAYS = 14;
const DAY_MS = 86400000;
const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
// Only a name this file gives. Whatever else lies in the folder stays there.
const OUR_NAME = /^picture-\d{8}-\d{6}-[0-9a-f]{8}\.png$/;

// chat:imagePaste of code.claude.com/docs/en/keybindings: Alt+V on Windows, else Ctrl+V.
const pictureKey = (platform) => (platform === 'win32' ? '\x1bv' : '\x16');

/**
 * What stands behind the terminal of a session, kept in its record in main.js.
 *   claude   Claude Code runs in it
 *   shell    the shell that reads what is typed; for claude only its family counts
 *   wsl      it sees the disks of Windows under /mnt; distro: which one, if known
 *   ssh      it runs on another computer
 * A command in front of claude ("ssh host --") is all that tells of the last two there.
 */
function describeTerminal({ isPlainTerminal, shell, args = [], preLaunchCmd = '' }) {
  if (isPlainTerminal) {
    const wsl = isWslShell(shell);
    const at = args.indexOf('-d');
    return { claude: false, shell, wsl, ssh: false, distro: wsl && at >= 0 ? args[at + 1] : null };
  }
  const starts = (program) => new RegExp(`(?:^|[\\s&|;\\\\/"'])${program}(?:\\.exe)?["']?(?=\\s|$)`, 'i').test(preLaunchCmd || '');
  const distro = /\s(?:-d|--distribution)[\s=]+"?([^\s"]+)/.exec(preLaunchCmd || '');
  const wsl = starts('wsl');
  return { claude: true, shell, wsl, ssh: starts('ssh'), distro: wsl && distro ? distro[1] : null };
}

/** The path as the WSL distribution sees it, or null when it does not see it. */
function pathInWsl(file, distro) {
  const own = /^[\\/]{2}(?:wsl\$|wsl\.localhost)[\\/]([^\\/]+)(.*)$/i.exec(file);
  if (own) return distro && own[1].toLowerCase() === distro.toLowerCase() ? own[2].replace(/\\/g, '/') || '/' : null;
  return /^[a-z]:[\\/]/i.test(file) ? windowsToWslPath(file) : null;
}

/** One path, quoted for whoever reads the line. It has no control characters (textForPaths). */
function quotePath(file, { claude, shell, wsl, ssh }, platform) {
  if (claude) {
    // A prompt, not a shell. Claude Code takes one pair of quotes off a path.
    const windows = platform === 'win32' && !wsl && !ssh;
    return windows || (file.includes("'") && !/["\\$`]/.test(file)) ? `"${file}"` : quoteArgForShell('sh', file);
  }
  const base = path.win32.basename(shell).toLowerCase().replace(/\.exe$/, '');
  // Typed at the prompt of cmd, plain quotes do, for its own commands too. Only %NAME% is filled in inside them.
  if (isCmdShell(shell)) return file.includes('%') ? quoteCmdArg(file) : `"${file}"`;
  // PowerShell ends a '...' at a typographic quote as well.
  if (/^(?:powershell|pwsh)/.test(base)) return "'" + file.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&') + "'";
  // fish reads \\ and \' inside '...'.
  if (base === 'fish') return "'" + file.replace(/[\\']/g, '\\$&') + "'";
  // Nushell knows no way to write a ' inside '...'.
  if (base === 'nu' && file.includes("'")) return '"' + file.replace(/[\\"]/g, '\\$&') + '"';
  return quoteArgForShell(shell, file);
}

/** { text } to paste for these files, or { error }. All of them or none. */
function textForPaths(paths, terminal, platform) {
  if (!Array.isArray(paths) || !paths.length || paths.some((p) => typeof p !== 'string' || p === '')) return { error: 'Not pasted: there is no path.' };
  // Typed into a terminal these are keys: Enter, Ctrl+C, the start of a sequence.
  if (paths.some((p) => /[\x00-\x1f\x7f-\x9f]/.test(p))) return { error: 'Not pasted: a file name has a line break or a control character in it.' };
  // On Windows with one kind of slash: a page puts a folder and a name that Git gave together with the other one.
  const seen = platform !== 'win32' ? paths : paths.map((p) => (terminal.wsl ? pathInWsl(p, terminal.distro) : p.replace(/\//g, '\\')));
  if (seen.includes(null)) return { error: 'Not pasted: this WSL session cannot reach that folder.' };
  // The space at the end keeps the next paste, or the next word, apart from the last path.
  return { text: seen.map((p) => `${quotePath(p, terminal, platform)} `).join('') };
}

/**
 * The same for a text field of the app, whose text goes to Claude Code: '@src/a.js @"/other/b c.md" ',
 * below `folder` where the file is in it. A name with a quotation mark cannot be written so, and is quoted
 * as at the prompt.
 */
function textForField(paths, folder, terminal, platform) {
  const quoted = textForPaths(paths, terminal, platform);
  if (quoted.error) return quoted;
  const { relative, isAbsolute, sep } = platform === 'win32' ? path.win32 : path.posix;
  const written = paths.map((file) => {
    const below = folder ? relative(folder, file) : '';
    if (below && below !== '..' && !below.startsWith('..' + sep) && !isAbsolute(below)) return atPath(below.split(sep).join('/'));
    return atPath(terminal.wsl && platform === 'win32' ? pathInWsl(file, terminal.distro) : file);
  });
  return { text: written.map((one, i) => (one === null ? textForPaths([paths[i]], terminal, platform).text : `${one} `)).join('') };
}

function createPictureFolder({ dir, now = () => new Date() }) {
  /** Writes the picture into a new file and gives its path. */
  async function save(bytes) {
    const at = now();
    const day = `${at.getFullYear()}${two(at.getMonth() + 1)}${two(at.getDate())}`;
    const time = `${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}`;
    const file = path.join(dir, `picture-${day}-${time}-${crypto.randomBytes(4).toString('hex')}.png`);
    // A screenshot can show anything: for this user only.
    await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(file, bytes, { flag: 'wx', mode: 0o600 });
    return file;
  }

  /** Removes the pictures that are older than KEEP_DAYS. Gives their number. */
  async function clean() {
    let names;
    try { names = await fs.promises.readdir(dir); } catch { return 0; } // nothing was pasted yet
    let gone = 0;
    for (const name of names) {
      if (!OUR_NAME.test(name)) continue;
      const file = path.join(dir, name);
      try {
        const stat = await fs.promises.lstat(file);
        if (!stat.isFile() || now() - stat.mtimeMs <= KEEP_DAYS * DAY_MS) continue;
        await fs.promises.unlink(file);
        gone++;
      } catch { /* open in another program: the next start tries again */ }
    }
    return gone;
  }

  return { save, clean };
}

function registerSessionPasteIpc({ ipcMain, log, dir, findSession, settingsOf = () => ({}), platform = process.platform }) {
  const folder = createPictureFolder({ dir });
  // { projectPath }: a session that is about to start there, and inText: a text field of the app (public/field-files.js).
  const terminalOf = (sessionId) => {
    if (sessionId && typeof sessionId === 'object') {
      const { preLaunchCmd } = settingsOf(String(sessionId.projectPath || ''));
      return describeTerminal({ isPlainTerminal: false, preLaunchCmd });
    }
    const session = findSession(sessionId);
    return session && !session.exited ? session.terminalKind : null;
  };
  const ended = { error: 'Not pasted: the session has ended.' };

  // { key } the program takes the picture itself, { save: true } it needs a file.
  ipcMain.handle('session-paste-how', (_event, sessionId) => {
    const terminal = terminalOf(sessionId);
    if (!terminal) return ended;
    return terminal.claude && !terminal.wsl && !terminal.ssh ? { key: pictureKey(platform) } : { save: true };
  });

  ipcMain.handle('session-paste-paths', (_event, sessionId, paths) => {
    const terminal = terminalOf(sessionId);
    if (!terminal) return ended;
    const made = sessionId?.inText === true ? textForField(paths, String(sessionId.projectPath || ''), terminal, platform) : textForPaths(paths, terminal, platform);
    return made.text && terminal.ssh ? { ...made, note: 'Path pasted. The file is on this computer, and the session runs on another one.' } : made;
  });

  ipcMain.handle('session-paste-picture', async (_event, sessionId, bytes) => {
    const terminal = terminalOf(sessionId);
    if (!terminal) return ended;
    const picture = Buffer.from(bytes instanceof ArrayBuffer ? bytes : new ArrayBuffer(0));
    if (picture.length > MAX_PICTURE_BYTES) return { error: 'Not pasted: the picture is too large.' };
    if (!picture.subarray(0, PNG_START.length).equals(PNG_START)) return { error: 'Not pasted: the picture has a format that cannot be read.' };
    let file;
    try { file = await folder.save(picture); } catch (err) {
      log.error('[paste] could not save a picture:', err.message);
      return { error: `Not pasted: the picture could not be saved (${err.code || 'unknown reason'}).` };
    }
    const made = textForPaths([file], terminal, platform);
    if (made.error) return made;
    return { ...made, note: terminal.ssh
      ? 'Picture saved, and its path pasted. The file is on this computer, and the session runs on another one.'
      : `Picture saved as a file, and its path pasted. The file is kept for ${KEEP_DAYS} days.` };
  });

  return { clean: folder.clean };
}

module.exports = { describeTerminal, pathInWsl, textForPaths, textForField, createPictureFolder, registerSessionPasteIpc, MAX_PICTURE_BYTES };
