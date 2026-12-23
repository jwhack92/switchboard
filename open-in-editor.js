'use strict';
// open-in-editor.js: starts the user's editor with a file of the viewer, at a line.
//
// The page names a file, a line and one of the editors below; the program and its
// arguments are made here. start() is the one place that starts it: the file is
// an argument and no shell reads it, so a name like "a & b.txt" is only a name.
//
// An editor is looked for in the places its installer uses and in the folders of
// PATH, each time the menu opens. A .cmd is never taken: Windows gives it to a
// shell. It shows any file as text, so there is no list of types as in
// open-outside.js, but the rules for the place of a file are the same.

const nodeFs = require('fs');
const path = require('path');
const { spawn } = require('./spawn-off-main');
const { isLocalFolder } = require('./terminal-file-links');
const { buildPtyEnv } = require('./pty-env');

const CHOICE_KEY = 'editorChoice';

// "name:3" at the end of a name would be read as a line of the file "name".
const withLine = (file, line) => (line && !/:\d+(?::|$)/.test(file) ? `${file}:${line}` : null);
const goto = (file, line) => (withLine(file, line) ? ['--goto', withLine(file, line)] : [file]);
const colon = (file, line) => [withLine(file, line) || file];
const plus = (file, line) => (line ? [`+${line}`, file] : [file]);

// win: below the folders of installed programs; mac: below /Applications; bin: in PATH on Linux and macOS.
const EDITORS = [
  { id: 'vscode', name: 'VS Code', args: goto, win: ['Microsoft VS Code\\Code.exe'], mac: 'Visual Studio Code.app/Contents/Resources/app/bin/code', bin: ['code'] },
  { id: 'vscode-insiders', name: 'VS Code Insiders', args: goto, win: ['Microsoft VS Code Insiders\\Code - Insiders.exe'], mac: 'Visual Studio Code - Insiders.app/Contents/Resources/app/bin/code', bin: ['code-insiders'] },
  { id: 'cursor', name: 'Cursor', args: goto, win: ['cursor\\Cursor.exe'], mac: 'Cursor.app/Contents/Resources/app/bin/cursor', bin: ['cursor'] },
  { id: 'windsurf', name: 'Windsurf', args: goto, win: ['Windsurf\\Windsurf.exe'], mac: 'Windsurf.app/Contents/Resources/app/bin/windsurf', bin: ['windsurf'] },
  { id: 'vscodium', name: 'VSCodium', args: goto, win: ['VSCodium\\VSCodium.exe'], mac: 'VSCodium.app/Contents/Resources/app/bin/codium', bin: ['codium'] },
  { id: 'notepad++', name: 'Notepad++', args: (file, line) => (line ? [`-n${line}`, file] : [file]), win: ['Notepad++\\notepad++.exe'], bin: [] },
  { id: 'sublime', name: 'Sublime Text', args: colon, win: ['Sublime Text\\sublime_text.exe', 'Sublime Text 3\\sublime_text.exe'], mac: 'Sublime Text.app/Contents/SharedSupport/bin/subl', bin: ['subl'] },
  { id: 'zed', name: 'Zed', args: colon, win: ['Zed\\bin\\zed.exe'], mac: 'Zed.app/Contents/MacOS/cli', bin: ['zed'] },
  { id: 'kate', name: 'Kate', args: (file, line) => (line ? ['-l', String(line), file] : [file]), win: ['Kate\\bin\\kate.exe'], bin: ['kate'] },
  { id: 'gedit', name: 'gedit', args: plus, win: [], bin: ['gedit'] },
  { id: 'gnome-text-editor', name: 'Text Editor', args: plus, win: [], bin: ['gnome-text-editor'] },
];

function createOpenInEditor({ getSetting, setSetting, home, env = process.env, platform = process.platform, fsp = nodeFs.promises, spawn: run = spawn }) {
  const windows = platform === 'win32';
  const paths = windows ? path.win32 : path.posix;
  const variable = (name) => env[name] ?? env[Object.keys(env).find((key) => key.toUpperCase() === name.toUpperCase())];

  /** Every file that would be this editor, the likeliest first. */
  function places({ win, mac, bin }) {
    // A folder that is not named in full would be one below wherever the app was started.
    const inPath = String(variable('PATH') || '').split(windows ? ';' : ':').map((dir) => dir.replace(/^"|"$/g, '')).filter((dir) => paths.isAbsolute(dir));
    if (windows) {
      const local = variable('LOCALAPPDATA');
      const roots = [local && paths.join(local, 'Programs'), variable('ProgramFiles'), variable('ProgramW6432'), variable('ProgramFiles(x86)')].filter(Boolean);
      const files = win.map((file) => paths.basename(file));
      // VS Code and its kin put their folder "bin" into PATH; the program is one above it.
      return [...roots.flatMap((root) => win.map((file) => paths.join(root, file))),
        ...inPath.flatMap((dir) => files.flatMap((file) => [paths.join(dir, file), ...(paths.basename(dir).toLowerCase() === 'bin' ? [paths.join(dir, '..', file)] : [])]))]
        .filter((file) => isLocalFolder(file, platform));
    }
    const apps = platform === 'darwin' && mac ? [paths.join('/Applications', mac), ...(home ? [paths.join(home, 'Applications', mac)] : [])] : [];
    return [...apps, ...inPath.flatMap((dir) => bin.map((name) => paths.join(dir, name)))];
  }

  async function isProgram(file) {
    try {
      if (!(await fsp.stat(file)).isFile()) return false;
      if (!windows) await fsp.access(file, nodeFs.constants.X_OK);
      return true;
    } catch { return false; }
  }

  async function programOf(editor) {
    for (const file of new Set(places(editor))) if (await isProgram(file)) return file;
    return null;
  }

  /** { editors: [{ id, name }], chosen }: the ones on this computer, and the one used last if it is still there. */
  async function list() {
    const found = (await Promise.all(EDITORS.map(async (editor) => (await programOf(editor) ? { id: editor.id, name: editor.name } : null)))).filter(Boolean);
    const chosen = getSetting(CHOICE_KEY);
    return { editors: found, chosen: found.some(({ id }) => id === chosen) ? chosen : null };
  }

  /** The one place that starts an editor. */
  function start(program, args) {
    // What VS Code gives its own terminals would send the file to that window.
    const own = buildPtyEnv(env, platform);
    for (const name of Object.keys(own)) if (/^(?:VSCODE|ELECTRON)_/i.test(name)) delete own[name];
    return new Promise((resolve, reject) => {
      const child = run(program, args, { shell: false, detached: true, stdio: 'ignore', cwd: home, env: own });
      child.once('error', reject);
      child.once('spawn', () => { child.unref(); resolve(); });
    });
  }

  /** → { ok } or { ok: false, error }. Which editor it was is kept. */
  async function open({ filePath, line, editor: id } = {}) {
    const no = (error) => ({ ok: false, error });
    const editor = EDITORS.find((one) => one.id === id);
    if (!editor) return no('This editor is not known.');
    const isLocal = (file) => isLocalFolder(file, platform) && !(windows && file.slice(2).includes(':'));
    if (typeof filePath !== 'string' || !paths.isAbsolute(filePath) || !isLocal(filePath)) return no('This is not a file on this computer.');
    try {
      const real = await fsp.realpath(filePath);
      if (!isLocal(real) || !(await fsp.stat(real)).isFile()) return no('This is not a file on this computer.');
      // Not a text to an editor but a list of folders, settings and tasks to load.
      if (/\.code-workspace$/i.test(real)) return no('An editor would load this file as a workspace. Use "Show in folder".');
      const program = await programOf(editor);
      if (!program) return no(`${editor.name} is no longer on this computer. Choose another editor.`);
      await start(program, editor.args(real, Number.isInteger(line) && line > 0 ? line : 0));
      setSetting(CHOICE_KEY, id);
      return { ok: true };
    } catch (err) {
      return no(err.code === 'ENOENT' ? 'The file is no longer there.' : `${editor.name} did not start. ${err.message}`);
    }
  }

  return { list, open };
}

function registerOpenInEditor(ipcMain, options) {
  const editors = createOpenInEditor(options);
  ipcMain.handle('list-editors', () => editors.list());
  ipcMain.handle('open-in-editor', (_event, wanted) => editors.open(wanted || undefined));
}

module.exports = { createOpenInEditor, registerOpenInEditor, EDITORS, CHOICE_KEY };
