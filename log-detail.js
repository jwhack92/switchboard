'use strict';
// log-detail.js: more detail in main.log until the app closes, for a fault that has to be
// looked for. The user turns it on in the settings, and it holds at once, everywhere:
//   main      the lines that are otherwise left out, and every request of a window with its time
//   windows   what their scripts report (main.js passes the console of each page on)
//   threads   when one starts and when it ends
// A request is logged by its name and never with what it carried: that is what the user
// typed and what sessions printed. Nothing in the log says either, and what a message of an
// error could quote of it is taken out of every line (withoutContent).
//
// The log is two files of 4 MB at most: when one is full it becomes main.old.log.

const fsp = require('fs/promises');
const path = require('path');

const FILE_BYTES = 4 * 1024 * 1024;
const LINES_IN_A_SECOND = 40; // a grid that opens asks for much at once
const LONGEST_DETAIL = 1000;

/** A line without what it could have of a text: V8 quotes what it could not parse, and a terminal its escape sequences. */
function withoutContent(text) {
  return text
    // It quotes some 40 characters, line breaks and all.
    .replace(/(?:\.\.\.)?"[^]{0,200}?"(?:\.\.\.)?(?= is not valid JSON)/g, '[text]')
    .replace(/(Unexpected token )(?:'[^]{1,8}?'|[^\s'])(?=,| in JSON)/gu, '$1[character]')
    // https://name:word@host, as git and other programs repeat an address they were given.
    .replace(/\b([a-z][a-z0-9+.-]{0,20}:\/\/)[^\s/?#'"<>]+@/gi, '$1')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]/g, '');
}

/** A message with the last name of each path in it: "'/home/me/repo' already exists" -> "'repo' already exists". For what git and the disk say. */
function withoutFolders(text) {
  return String(text).replace(/(?:\b[a-z]:[\\/]|(?<![:\\/])[\\/]{2}|(?<![\w.:~\\/-])\/)[^\n'"]*/gi, (whole) => whole.replace(/[\\/]+$/, '').replace(/^.*[\\/]/, '') || whole);
}

/** A line of the console of a page. The browser names every address it did not load, and those stand in files and answers: only where one leads is kept. */
function fromPage(text) {
  return String(text).replace(/\bdata:[^\s'"]+/gi, 'data:[text]')
    .replace(/\b(https?:\/\/)(?:[^\s'"/?#@]*@)?([^\s'"/?#]+)[^\s'"]*/gi, '$1$2/[address]');
}

// What an error may say beside its message. Others hold what a program was started with
// (spawnargs, cmd: a prompt), what it printed (stdout, stderr) or was given (input).
const ERROR_FIELDS = ['code', 'errno', 'syscall', 'signal', 'killed'];

/** An error as one text, with those it came from. */
function errorText(err, depth = 0) {
  const fields = ERROR_FIELDS.filter((name) => ['string', 'number', 'boolean'].includes(typeof err[name])).map((name) => `${name}: ${err[name]}`);
  const text = String(err.stack || err) + (fields.length ? ` { ${fields.join(', ')} }` : '');
  return depth < 3 && err.cause instanceof Error ? `${text}\n[cause]: ${errorText(err.cause, depth + 1)}` : text;
}

/** For electron-log: every message before it is written. */
function cleanMessage(message) {
  const data = message.data.map((one) => {
    if (typeof one === 'string') {
      const text = withoutContent(one);
      return message.level === 'debug' && text.length > LONGEST_DETAIL ? `${text.slice(0, LONGEST_DETAIL)}…` : text;
    }
    if (!(one instanceof Error)) return one;
    // One that is only its message and stack stays what it is.
    const more = Object.keys(one).length > 0 || 'cause' in one || 'errors' in one;
    const whole = more ? errorText(one) : String(one.stack || one);
    const text = withoutContent(whole);
    return !more && text === whole ? one : text;
  });
  return { ...message, data };
}

function createLogDetail({ log, now = () => performance.now() }) {
  let on = false;
  let usual = null;     // the level of the file while it is off
  let second = 0;
  let lines = 0;
  let leftOut = 0;
  let tell = () => {};

  log.hooks?.push(cleanMessage);
  log.transports.file.maxSize = FILE_BYTES;

  /** A line that is only there with more detail. */
  function trace(text) {
    if (!on) return;
    const at = Math.floor(now() / 1000);
    if (at !== second) {
      if (leftOut) log.debug(`[detail] ${leftOut} more lines in that second`);
      second = at;
      lines = leftOut = 0;
    }
    if (++lines > LINES_IN_A_SECOND) { leftOut++; return; }
    log.debug(text);
  }

  function set(wanted) {
    if (on === wanted) return;
    if (wanted) {
      usual = log.transports.file.level;
      log.transports.file.level = 'debug';
      on = true;
      log.info('[detail] more detail from here on, until the app closes');
    } else {
      on = false;
      log.info('[detail] no more detail');
      log.transports.file.level = usual;
    }
    tell(on);
  }

  /** Every request registered from here on is logged with its time. After main-stall.js, which times them too. */
  function wrapIpc(ipcMain) {
    const original = ipcMain.handle;
    ipcMain.handle = function (channel, fn) {
      return original.call(this, channel, (event, ...args) => {
        if (!on) return fn(event, ...args);
        const from = now();
        const done = (how) => trace(`[ipc] ${channel}, page ${event?.sender?.id ?? '?'}: ${how} in ${Math.round(now() - from)} ms`);
        let answer;
        try { answer = fn(event, ...args); } catch (err) { done('failed'); throw err; }
        if (typeof answer?.then !== 'function') { done('answered'); return answer; }
        return answer.then((value) => { done('answered'); return value; }, (err) => { done('failed'); throw err; });
      });
    };
  }

  function watch({ app, proc }) {
    app.on('browser-window-focus', (_event, win) => trace(`[window] window ${win.id} has the keyboard`));
    app.on('browser-window-blur', (_event, win) => trace(`[window] window ${win.id} no longer has the keyboard`));
    // Only 'exit': with a listener for its errors a thread would fail in silence.
    proc.on('worker', (worker) => {
      const id = worker.threadId;
      const from = now();
      trace(`[thread] ${id} started`);
      worker.once('exit', (code) => trace(`[thread] ${id} ended with ${code} after ${Math.round(now() - from)} ms`));
    });
  }

  /** { on, file, bytes, most } */
  async function state() {
    const file = log.transports.file.getFile().path;
    const { dir, name, ext } = path.parse(file);
    const sizes = await Promise.all([file, path.join(dir, `${name}.old${ext}`)].map((one) => fsp.stat(one).then(({ size }) => size, () => 0)));
    return { on, file, bytes: sizes[0] + sizes[1], most: 2 * FILE_BYTES };
  }

  function register({ ipcMain, broadcast, shell }) {
    tell = (value) => broadcast('log-detail', value);
    ipcMain.handle('log-state', () => state());
    ipcMain.handle('log-detail-set', (_event, wanted) => { set(wanted === true); return state(); });
    ipcMain.handle('log-show', () => { shell.showItemInFolder(log.transports.file.getFile().path); });
  }

  return { isOn: () => on, set, trace, wrapIpc, watch, state, register };
}

module.exports = { createLogDetail, withoutContent, withoutFolders, fromPage, cleanMessage, LINES_IN_A_SECOND };
