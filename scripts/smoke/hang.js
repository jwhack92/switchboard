'use strict';

// A window that gives no answer: where it stands, and where the main process does, for a page
// waits for it in a synchronous call. Said once for each start of the app, as lines with NOTE.

const fs = require('fs');

const WAIT_MS = 4000;

const places = (frames) => frames.slice(0, 12).map((f) => `${f.functionName || '(no name)'} ${String(f.url || '').split('/').slice(-2).join('/')}:${f.location.lineNumber + 1}`).join(' < ');

/** Stops the JavaScript of a page or of the main process for a moment. When nothing stops, none runs: it waits in the program itself, or has nothing to do. */
async function stackOf(one) {
  const before = one.onEvent;
  try {
    const paused = new Promise((resolve) => { one.onEvent = (method, params) => { if (method === 'Debugger.paused') resolve(params.callFrames); }; });
    void one.send('Debugger.enable', {}, WAIT_MS).catch(() => {});
    void one.send('Debugger.pause', {}, WAIT_MS).catch(() => {});
    // Gives a main process or a page at rest something to stop in.
    void one.send('Runtime.evaluate', { expression: '0' }, WAIT_MS).catch(() => {});
    const frames = await Promise.race([paused, new Promise((resolve) => { setTimeout(resolve, WAIT_MS, null); })]);
    return frames ? places(frames) : 'nothing stops: it waits outside of JavaScript';
  } finally {
    one.onEvent = before;
    void one.send('Debugger.resume', {}, WAIT_MS).catch(() => {});
    void one.send('Debugger.disable', {}, WAIT_MS).catch(() => {});
  }
}

/** What the processes of the app do, on Linux. A child of main in a group of its own too: main waits for it until it has begun its program. */
function processes(group) {
  if (process.platform !== 'linux') return [];
  const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return ''; } };
  return fs.readdirSync('/proc').filter((pid) => /^\d+$/.test(pid)).flatMap((pid) => {
    const stat = read(`/proc/${pid}/stat`);
    const [state, parent, pgrp] = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
    if (Number(pgrp) !== group && Number(parent) !== group) return [];
    const command = read(`/proc/${pid}/cmdline`);
    const type = /--type=([\w-]+)/.exec(command)?.[1] || (Number(pid) === group ? 'main' : `child "${command.split('\0').slice(0, 3).join(' ').slice(0, 60)}"`);
    const ticks = stat.slice(stat.lastIndexOf(')') + 2).split(' ').slice(11, 13).join('+');
    return [`${type} ${pid} ${state} ${read(`/proc/${pid}/wchan`)} ticks ${ticks}`];
  });
}

async function describeHang(app, say = console.log) {
  try {
    const before = processes(app.child.pid);
    const pages = await Promise.all(app.pages.map(async (page, i) => `window ${i + 1}: ${await stackOf(page)}`));
    for (const line of pages) say(`NOTE hang, ${line}`);
    if (app.mainUrl) {
      const main = await app.main().catch((err) => { say(`NOTE hang, main: ${err.message}`); return null; });
      if (main) {
        say(`NOTE hang, main: ${await stackOf(main)}`);
        main.ws.terminate();
      }
    }
    for (const line of [...before, ...processes(app.child.pid).map((l) => `later ${l}`)]) say(`NOTE hang, ${line}`);
  } catch (err) { say(`NOTE hang: it could not be looked at: ${err.message}`); }
}

module.exports = { describeHang };
