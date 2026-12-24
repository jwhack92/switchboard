'use strict';
// missing-package.js: what to do when a package of the app is missing, or was built for another
// version: "npm install" was forgotten after a change of the version, or did not come to its end.
// Without this the user reads only a stack in a box about a JavaScript error.
//
// main.js asks it from its first lines on. Once main-faults.js listens, that asks it.
// It may need no package itself.

const TITLE = 'Switchboard cannot start';
/** By its name, and not a file of the app: './x', '/x' or 'C:\x'. */
const NOT_FOUND = /^Cannot find module '((?:@[^'/\\]+\/)?[^'./\\:@][^'/\\:]*)(?:\/[^']*)?'/;
/** What Node, `bindings`, node-pty and better-sqlite3 (13: a path that ends in .node) say of a compiled part. */
const DOES_NOT_FIT = /NODE_MODULE_VERSION|Cannot find module '[^'\n]*[\\/]node_modules[\\/][^'\n]*\.node'|Could not locate the bindings file|Failed to load native module|\.node.* is not a valid Win32 application|\.node: (?:invalid ELF header|wrong ELF class)/s;

/** { title, text } for the user, or null: it is another fault. dir: the folder of the app. */
function whatIsMissing(error, { dir = __dirname, isPackaged = false } = {}) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const name = error?.code === 'MODULE_NOT_FOUND' ? NOT_FOUND.exec(message)?.[1] : null;
  if (!name && !DOES_NOT_FIT.test(message)) return null;
  const what = name ? `The package “${name}” is missing.` : `A package does not fit this version.\n${message.split('\n')[0]}`;
  const help = isPackaged ? 'Install Switchboard again.' : `Run this in ${dir}, then start Switchboard again:\n\n    npm install`;
  return { title: TITLE, text: `${what}\n\n${help}\n\nYour sessions and settings are not touched.` };
}

/** Until main-faults.js listens. Any other fault is told as Electron does, which says nothing once somebody listens. Returns what ends it. */
function watchTheStart({ app, dialog, proc = process, dir }) {
  const listener = (error) => {
    const missing = whatIsMissing(error, { dir, isPackaged: app.isPackaged });
    const { title, text } = missing || { title: 'A JavaScript error occurred in the main process', text: `Uncaught Exception:\n${error?.stack || error}` };
    console.error(`${title}\n${text}`);
    dialog.showErrorBox(title, text);
    if (missing) app.exit(1);
  };
  proc.on('uncaughtException', listener);
  return () => proc.off('uncaughtException', listener);
}

module.exports = { whatIsMissing, watchTheStart };
