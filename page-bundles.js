'use strict';
// page-bundles.js: the pages load a few files that are built (the editor's, for
// one) and that git does not keep. "npm start" builds them, but the icon on the
// taskbar starts the app without npm (scripts/launcher.cs). After a checkout of
// another version it would run with the bundle of the one before: things that
// need the new one are then missing without a word.
//
// So a start from a source folder builds a bundle that is missing or older than
// its source, with the command package.json has for it. That takes a tenth of a
// second, and only the first start after a checkout does it. An installed app
// brings its bundles along.

const nodeFs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const BUILD_WITHIN_MS = 30000;

/** What package.json builds for the pages: [{ outfile, args }], args for esbuild. */
function bundlesOf(scripts) {
  return Object.entries(scripts || {}).flatMap(([name, command]) => {
    const args = String(command).split(/\s+/);
    const outfile = args.find((arg) => arg.startsWith('--outfile='))?.slice('--outfile='.length);
    return name.startsWith('bundle:') && args[0] === 'esbuild' && outfile ? [{ outfile, args: args.slice(1) }] : [];
  });
}

/** The program itself: node_modules/.bin has a script for a shell. */
function esbuildProgram(root) {
  const file = process.platform === 'win32' ? 'esbuild.exe' : 'bin/esbuild';
  return require.resolve(`@esbuild/${process.platform}-${process.arch}/${file}`, { paths: [path.join(root, 'node_modules', 'esbuild'), root] });
}

/** Answers the bundles it built. Never throws: with an old bundle the app still runs. */
function buildStaleBundles({ root, log, fs = nodeFs, build = (args) => execFileSync(esbuildProgram(root), [...args, '--log-level=error'], { cwd: root, windowsHide: true, timeout: BUILD_WITHIN_MS, stdio: ['ignore', 'ignore', 'pipe'] }) }) {
  const changedAt = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };
  const built = [];
  try {
    const { scripts } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
    // One of these files can import another.
    const pages = path.join(root, 'public');
    const newest = Math.max(...fs.readdirSync(pages).filter((name) => name.endsWith('-setup.js')).map((name) => changedAt(path.join(pages, name))));
    for (const { outfile, args } of bundlesOf(scripts)) {
      const file = path.join(root, outfile);
      if (changedAt(file) >= newest) continue;
      try {
        build(args);
        const now = new Date();
        fs.utimesSync(file, now, now); // it may have been left alone, being the same
        built.push(outfile);
        log.info(`[startup] built ${outfile}: it was older than its source`);
      } catch (err) {
        log.error(`[startup] ${outfile} is missing or older than its source and could not be built. Run npm ci, then npm start:`, String(err.stderr || err.message).slice(0, 2000));
      }
    }
  } catch (err) {
    log.error('[startup] the built files of the pages were not checked:', err.message);
  }
  return built;
}

module.exports = { bundlesOf, buildStaleBundles };
