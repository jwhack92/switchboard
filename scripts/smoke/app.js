'use strict';

// Starts the real app with a debugging port and drives its windows over the
// Chrome DevTools Protocol, with real mouse and key events.

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const WebSocket = require('ws');
const { describeHang } = require('./hang');
const { createLogErrors } = require('./log-errors');

const repo = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** On a computer that is busy with other work: SMOKE_PATIENCE=4 waits four times as long. */
const PATIENCE = Math.max(1, Number(process.env.SMOKE_PATIENCE) || 1);

/** Asks until the answer is truthy. what: named in the error, so a timeout says what was missing. */
async function waitFor(what, ask, ms = 8000) {
  ms *= PATIENCE;
  const until = Date.now() + ms;
  let last = '';
  for (;;) {
    try {
      const answer = await ask();
      if (answer) return answer;
      last = '';
    } catch (err) {
      last = ` (${err.message.split('\n')[0]})`;
    }
    if (Date.now() > until) throw new Error(`waited ${ms / 1000} s for ${what}${last}`);
    await sleep(100);
  }
}

/** One window. Errors of the page go to onError, those from before the connection too: Chromium sends them again. */
class Page {
  constructor(target, onError, { activeOnTop = false } = {}) {
    this.activeOnTop = activeOnTop;
    this.targetId = target.id;
    this.pending = new Map();
    this.seq = 0;
    this.onEvent = null; // takes the events for a while, a heap snapshot for one
    this.requests = []; // what the page asked for, once Network.enable was sent
    this.clicks = 0; // so that a check can say it used none
    this.ws = new WebSocket(target.webSocketDebuggerUrl, { perMessageDeflate: false });
    this.ws.on('message', (raw) => {
      const { id, method, params, result, error } = JSON.parse(raw);
      const call = this.pending.get(id);
      if (call) {
        this.pending.delete(id);
        if (error) call.reject(new Error(error.message)); else call.resolve(result);
      } else if (this.onEvent) {
        this.onEvent(method, params);
      } else if (method === 'Runtime.exceptionThrown') {
        const { exception, text } = params.exceptionDetails;
        onError(`uncaught: ${(exception && exception.description) || text}`);
      } else if (method === 'Runtime.consoleAPICalled' && (params.type === 'error' || params.type === 'assert')) {
        onError(`console: ${params.args.map((a) => a.value ?? a.description ?? a.type).join(' ')}`);
      } else if (method === 'Log.entryAdded' && params.entry.level === 'error') {
        onError(`log: ${params.entry.text} ${params.entry.url || ''}`);
      } else if (method === 'Network.requestWillBeSent') {
        this.requests.push(params.request.url);
      } else if (method === 'Page.loadEventFired') {
        void this.pointerAway(); // a page that is loaded again finds the pointer of the computer again
      } else if (method === 'Page.javascriptDialogOpening') {
        onError(`dialog: ${params.message}`);
        this.send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      }
    });
    this.ws.on('error', () => {}); // a close follows
    this.ws.on('close', () => {
      this.closed = true;
      for (const call of this.pending.values()) call.reject(new Error('the window closed'));
      this.pending.clear();
    });
  }

  async open(ms) {
    await waitFor('the connection to a window', () => this.ws.readyState === WebSocket.OPEN);
    for (const domain of ['Runtime', 'Log', 'Page']) await this.send(`${domain}.enable`, {}, ms);
    // Without a window manager no window has the focus, and the page would not take keys.
    await this.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Most sets look for rows in their folders. With the cards on top (public/active-top.js) those stand behind one line.
    // A window that has just come may have no page yet, and nothing to write that in: until then it is tried again.
    if (!this.activeOnTop) {
      await waitFor('the page of a window', () => this.eval(`location.protocol === 'file:' && (localStorage.setItem('activeOnTop', '0'), typeof projectsLoadedOnce !== 'undefined' && projectsLoadedOnce && refreshSidebar(), true)`).catch(() => false), 10000).catch(() => {});
    }
    return this;
  }

  send(method, params = {}, ms = 10000) {
    if (this.closed) return Promise.reject(new Error('the window closed'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (method === 'Runtime.evaluate' && ms >= 10000) this.onSilent?.();
        reject(new Error(`no answer to ${method} in ${ms / 1000} s`));
      }, ms);
      const done = (settle) => (value) => { clearTimeout(timer); settle(value); };
      this.pending.set(id, { resolve: done(resolve), reject: done(reject) });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  /** The value of an expression in the page, where the names of its scripts are known. */
  async eval(expression, ms, awaitPromise = true) {
    const { result, exceptionDetails: thrown } = await this.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true }, ms);
    if (thrown) throw new Error((thrown.exception && thrown.exception.description) || thrown.text);
    return result.value;
  }

  /** The same for what is no promise. Waiting for one can fail while the page cleans up a lot of memory. */
  value(expression, ms) { return this.eval(expression, ms, false); }

  waitFor(what, expression, ms) {
    return waitFor(what, () => this.eval(expression), ms);
  }

  /**
   * Clicks an element at its middle, once nothing covers it there. The pointer
   * goes there first: some buttons only show under it, and may cover others. One in
   * the Sessions list shows only while the pointer is on its row or header.
   */
  async click(selector, what = selector) {
    const at = await this.pointAt(selector, what);
    this.clicks++;
    for (const type of ['mousePressed', 'mouseReleased']) await this.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
  }

  /** Puts the pointer on the element once that stays where it is: a list that still moves puts another row under it. */
  async pointAt(selector, what = selector) {
    let over = 'it is not in the page';
    let before = null;
    return waitFor(`${what} to be there and not covered`, async () => {
      const place = await this.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        // The whole row: it knows what lies over the edges of the list (scroll-margin).
        (el.closest('.session-item') || el).scrollIntoView({ block: 'nearest' });
        const box = el.getBoundingClientRect();
        const middle = (b) => ({ x: b.left + b.width / 2, y: b.top + b.height / 2 });
        if (box.width) return middle(box);
        const around = el.closest('.session-item, .project-header, .worktree-header')?.getBoundingClientRect();
        return around?.width ? { ...middle(around), first: true } : null;
      })()`);
      if (!place) return null;
      await this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: place.x, y: place.y });
      const isAtRest = before?.x === place.x && before.y === place.y;
      before = place;
      if (place.first) return null; // it shows now, and the next look finds it
      over = await this.eval(`(() => {
        const el = document.elementFromPoint(${place.x}, ${place.y});
        return document.querySelector(${JSON.stringify(selector)})?.contains(el) ? '' : 'over it at ${Math.round(place.x)}, ${Math.round(place.y)}: ' + (el ? el.outerHTML.slice(0, 120) : 'nothing');
      })()`);
      return !over && isAtRest && place;
    }).catch((err) => { throw new Error(`${err.message}: ${over || 'it does not come to rest'}`); });
  }

  /**
   * Off the list of sessions, by itself in each new window and after each load. The pointer of the
   * computer can rest where a window opens, and while one is on the list, that waits with new rows.
   * A window that does not show gives no answer.
   */
  pointerAway() { return this.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 900, y: 400 }, 2000).catch(() => {}); }

  /** modifiers: 2 Ctrl, 8 Shift. text is what the key types, if anything. */
  async key(key, { code = key, keyCode, text, modifiers = 0 } = {}) {
    const event = { key, code, windowsVirtualKeyCode: keyCode, modifiers };
    await this.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', text, ...event });
    await this.send('Input.dispatchKeyEvent', { type: 'keyUp', ...event });
  }

  /** Small letters and spaces, then Enter. */
  async typeLine(text) {
    for (const ch of text) await this.key(ch, { code: ch === ' ' ? 'Space' : `Key${ch.toUpperCase()}`, keyCode: ch.toUpperCase().charCodeAt(0), text: ch });
    await this.enter();
  }

  /** Any text at once, in place of what the clicked field holds. */
  async fill(selector, text, what) {
    await this.click(selector, what);
    await this.key('a', { code: 'KeyA', keyCode: 65, modifiers: 2 });
    await this.send('Input.insertText', { text });
  }

  /** Tab until the element has the keyboard. False when a terminal got it on the way: it keeps the Tab key. */
  async tabTo(selector, what = selector) {
    for (let i = 0; i < 200; i++) {
      const at = await this.eval(`(() => {
        const el = document.activeElement;
        return el.matches(${JSON.stringify(selector)}) ? 'there' : el.matches('.xterm-helper-textarea') ? 'terminal' : '';
      })()`);
      if (at) return at === 'there';
      await this.key('Tab', { keyCode: 9 });
    }
    throw new Error(`the Tab key does not reach ${what}`);
  }

  enter() { return this.key('Enter', { keyCode: 13, text: '\r' }); }
  escape() { return this.key('Escape', { keyCode: 27 }); }

  /** Yes to the question that is open, with the keyboard. Enter alone is Cancel where something cannot be undone (dialogs.js). */
  async sayYes() {
    await this.eval(`document.querySelector('.app-dialog .add-project-actions button:last-child').focus()`);
    await this.enter();
  }

  async screenshot(file) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }
}

/** The main process, over the debugger of Node (inspect: true). A connection like the one to a window, without a page. */
class MainProcess extends Page {
  async open() {
    await waitFor('the connection to the main process', () => this.ws.readyState === WebSocket.OPEN);
    await this.send('Runtime.enable');
    return this;
  }
}

// What stands after --electron on the command line of run.js, for the apps of both sets.
const at = process.argv.indexOf('--electron');
const SWITCHES = at > 0 ? process.argv.slice(at + 1) : [];
// The program after --program: a built app instead of this folder (npx electron-builder --dir).
const ownArgs = at > 0 ? process.argv.slice(0, at) : process.argv;
const PROGRAM = ownArgs.includes('--program') ? path.resolve(ownArgs[ownArgs.indexOf('--program') + 1] || '') : null;

/** Why a built app may not be started for a check, or null. One that knows where updates are would fetch and install them. */
function refuseProgram(program) {
  if (!fs.existsSync(program) || !fs.statSync(program).isFile()) return `there is no program ${program}`;
  const folders = [path.join(path.dirname(program), 'resources'), path.join(path.dirname(program), '..', 'Resources')];
  const updates = folders.map((dir) => path.join(dir, 'app-update.yml')).find((file) => fs.existsSync(file));
  return updates ? `it would look for updates: delete ${updates} from this copy first` : null;
}

/**
 * One start of the app. errors: what its windows reported since they were last taken, and the faults
 * in its log. expects: a pattern of those a check brings about itself.
 * appDir: the folder of the app, with its own Electron. extraArgs: options for Electron itself,
 * before the app; switches: the ones after it. inspect: with main().
 * program: a built app, which needs no folder and no Electron.
 */
class App {
  constructor({ env, userData, logFile, appDir = repo, extraArgs = [], switches = SWITCHES, inspect = false, activeOnTop = false, program = appDir === repo ? PROGRAM : null }) {
    this.pages = [];
    this.activeOnTop = activeOnTop; // whether its lists begin with the active sessions as cards
    this.errors = [];
    this.expects = null;
    this.exit = null; // { code, signal } once the process has ended
    const why = program && refuseProgram(program);
    if (why) throw new Error(`refused: ${why}`);
    const args = [
      ...extraArgs, ...(program ? [] : [appDir]), `--user-data-dir=${userData}`,
      '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', // 0: a free port, which it prints
      // Chromium asks for updates and dictionaries on its own; a check needs no network.
      '--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
      // A covered window must keep drawing, or its screenshot never comes.
      '--disable-features=CalculateNativeWinOcclusion', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding',
      ...(inspect ? ['--inspect=127.0.0.1:0'] : []),
      ...switches,
    ];
    // Neither root nor the runners of GitHub can use Chromium's sandbox on Linux.
    if (process.platform === 'linux') args.push('--no-sandbox');
    // On Linux a process group of its own, so that kill() reaches Chromium's helpers too.
    const electron = program || require(require.resolve('electron', { paths: [appDir] }));
    // A page that crashes on Linux may first be written out whole for the system's crash
    // reports, for a minute on a runner of GitHub. With this limit it is not.
    const command = process.platform === 'linux' ? ['prlimit', '--core=1:1', electron, ...args] : [electron, ...args];
    this.child = spawn(command[0], command.slice(1), { env, cwd: appDir, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
    this.child.on('error', (err) => { this.exit = { code: null, signal: err.message }; });
    this.child.on('exit', (code, signal) => { this.exit = { code, signal }; });
    const log = fs.createWriteStream(logFile, { flags: 'a' });
    let printed = '';
    for (const stream of [this.child.stdout, this.child.stderr]) {
      const look = createLogErrors((line) => { if (!this.expects?.test(line)) this.errors.push(`in the log: ${line}`); });
      stream.setEncoding('utf8');
      stream.on('data', (chunk) => {
        log.write(chunk);
        look(chunk);
        if (this.port && (this.mainUrl || !inspect)) return;
        printed += chunk;
        this.onPrinted?.(printed);
        const found = /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)\//.exec(printed);
        if (found) this.port = Number(found[1]);
        this.mainUrl = /Debugger listening on (ws:\/\/\S+)/.exec(printed)?.[1];
      });
    }
  }

  assertRunning() {
    if (this.exit) throw new Error(`the app has ended (code ${this.exit.code}, signal ${this.exit.signal})`);
  }

  /** The connection to the main process. Only of an app that was started with inspect. */
  async main() {
    const webSocketDebuggerUrl = await waitFor('the debugger of the main process', () => { this.assertRunning(); return this.mainUrl; }, 20000);
    return new MainProcess({ webSocketDebuggerUrl }, () => {}).open();
  }

  /**
   * Quits the app as its menu does. Only once the debugger is away: the app does not end while one is
   * connected, and Node crashes now and then when the connection goes while it writes to it (TcpHolder::WriteRaw).
   */
  async quit() {
    const main = await this.main();
    await main.send('Runtime.evaluate', { expression: `setTimeout(() => process.mainModule.require('electron').app.quit(), 500); 0` });
    main.ws.close();
    await waitFor('the debugger to be away', () => main.closed);
  }

  /** The app's windows as the debugging port lists them. */
  async targets() {
    this.assertRunning();
    const list = await (await fetch(`http://127.0.0.1:${this.port}/json/list`, { signal: AbortSignal.timeout(2000) })).json();
    return list.filter((t) => t.type === 'page' && t.url.endsWith('/public/index.html'));
  }

  /** Waits until the app has `count` windows, connects to the new ones and returns all, oldest first. pointer: false for a user who has not touched anything yet. */
  async windows(count, { pointer = true } = {}) {
    await waitFor('the debugging port of the app', () => { this.assertRunning(); return this.port; }, 20000);
    const targets = await waitFor(`${count} window(s)`, async () => {
      const found = await this.targets();
      return found.length === count && found;
    }, 15000);
    for (const target of targets) {
      if (this.pages.some((page) => page.targetId === target.id)) continue;
      const page = await new Page(target, (text) => this.errors.push(text), this).open();
      this.pages.push(page);
      page.onSilent = () => { if (!this.isLookedAt) { this.isLookedAt = true; void describeHang(this); } };
      if (pointer) await page.pointerAway();
    }
    return this.pages;
  }

  /** Ends the page of a window as a crash does, and connects to the one the app puts in its place. */
  async crash(page) {
    const target = (await this.targets()).find((t) => t.id === page.targetId);
    let gone = false;
    page.ws.on('message', (raw) => { gone = gone || JSON.parse(raw).method === 'Inspector.targetCrashed'; });
    await page.send('Inspector.enable');
    page.send('Page.crash').catch(() => {}); // a page that is gone does not answer
    await waitFor('the page to crash', () => gone || page.closed, 30000);
    page.ws.terminate();
    // Between the two pages a connection can be made that never gets an answer.
    const next = await waitFor('the new page to answer', async () => {
      const attempt = new Page(target, (text) => this.errors.push(text), this);
      try { return await attempt.open(2000); } catch { attempt.ws.terminate(); return null; }
    }, 20000);
    this.pages[this.pages.indexOf(page)] = next;
    await next.pointerAway();
    return next;
  }

  /** Closes a window as its close button does. The list says when it is gone: its connection can stay open. */
  async closeWindow(page) {
    page.send('Page.close').catch(() => {}); // the answer can be lost with the window
    await waitFor('a window to close', async () => this.exit
      || !(await this.targets().catch(() => [])).some((t) => t.id === page.targetId));
    page.ws.terminate();
    this.pages = this.pages.filter((other) => other !== page);
  }

  takeErrors() { return this.errors.splice(0); }

  /** For the end of a run that went wrong: the app and its helpers, at once. */
  async kill() {
    const { pid } = this.child;
    if (this.exit || !pid) return;
    if (process.platform === 'win32') spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    else process.kill(-pid, 'SIGKILL');
    await waitFor('the killed app to end', () => this.exit);
  }
}

module.exports = { App, Page, PATIENCE, waitFor, sleep, refuseProgram };
