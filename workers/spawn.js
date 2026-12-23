'use strict';
// The worker half of spawn-off-main.js: starts the programs, and passes on what they say.
const { workerData } = require('worker_threads');
const childProcess = require('child_process');

const { port, returned } = workerData;
const children = new Map(); // id → ChildProcess

const tell = (id, message) => port.postMessage({ id, ...message });
/** Only the message of an Error gets across by itself. */
const partsOf = ({ message, code, errno, syscall, path, signal, killed }) => Object.fromEntries(
  Object.entries({ message, code, errno, syscall, path, signal, killed }).filter(([, value]) => value !== undefined));

/**
 * Into the registry of driver-custody.js in the moment it has a number, and not when the main thread
 * hears of it: an app that is killed while its main thread is busy would leave a program that no later
 * start knows. One that cannot be recorded is ended. → null, or why.
 */
function notRecorded(custody, pid, startedAtMs, { dir, ...record }) {
  try { custody.register({ ...record, pid, startedAtMs }); return null; } catch (error) {
    let isGone = false;
    try { isGone = custody.killTree(pid).killed; } catch { /* seen to below */ }
    // taskkill has a limit of time, and nobody would find this one later.
    if (!isGone) try { process.kill(pid, 'SIGKILL'); } catch { /* it has ended */ }
    return { message: error.message, code: 'NOT_RECORDED' };
  }
}

/** The registry, ready to be written. Before the program starts: to load it takes longer than all the rest, and an app killed meanwhile left a program that nobody knew. */
function openRegistry({ dir }) {
  const store = require('../driver-store');
  const custody = require('../driver-custody');
  store.init({ dir });
  custody.init({ store });
  return custody;
}

/** Passes on what it prints, but no more than this ahead of who reads it: then the program waits, as at a full pipe. */
const AHEAD_BYTES = 1024 * 1024;
function passOn(id, out, stream) {
  let ahead = 0;
  stream.on('data', (chunk) => {
    ahead += chunk.length;
    if (ahead >= AHEAD_BYTES) stream.pause();
    tell(id, { out, chunk });
  });
  return (bytes) => {
    ahead -= bytes;
    if (ahead < AHEAD_BYTES && stream.isPaused()) stream.resume();
  };
}

function begin(id, kind, file, args, { record, ...options }) {
  if (kind === 'execFile') {
    const child = childProcess.execFile(file, args, options, (error, stdout, stderr) => tell(id, { answer: { error: error && partsOf(error), stdout, stderr } }));
    child.stdin?.on('error', () => {}); // it has ended without a look at it
    child.stdin?.end();
    return;
  }
  // Electron says this for a fork of the main thread; here it is said, so that no window opens.
  const asNode = kind === 'fork' && process.versions.electron ? { env: { ...(options.env || process.env), ELECTRON_RUN_AS_NODE: '1' } } : {};
  const custody = record && openRegistry(record);
  const startedAtMs = Date.now(); // not when it was asked for: another start can have been in the way for longer than the registry forgives
  const child = childProcess[kind](file, args, { ...options, ...asNode });
  let isOver = false;
  child.on('error', (error) => {
    // With a number it runs, and this is about something else: a message that did not arrive says so itself.
    if (child.pid !== undefined || isOver) return;
    isOver = true;
    children.delete(id);
    tell(id, { failed: partsOf(error) });
  });
  if (child.pid === undefined) return;
  const failed = record && notRecorded(custody, child.pid, startedAtMs, record);
  if (failed) { isOver = true; tell(id, { failed }); return; }
  children.set(id, child);
  tell(id, { pid: child.pid });
  child.taken = {};
  for (const out of ['stdout', 'stderr']) if (child[out]) child.taken[out] = passOn(id, out, child[out]);
  child.stdin?.on('error', (error) => tell(id, { inputError: partsOf(error) }));
  if (kind === 'fork') child.on('message', (said) => tell(id, { said }));
  child.on('exit', (code, signal) => tell(id, { exit: [code, signal] }));
  child.on('close', (code, signal) => { children.delete(id); tell(id, { close: [code, signal] }); });
}

port.on('message', ({ id, start, file, args, options, input, send, number, taken, out }) => {
  if (start) {
    try { begin(id, start, file, args, options); } catch (error) {
      // An argument that no program can have, as one with a zero in it.
      tell(id, start === 'execFile' ? { answer: { error: partsOf(error), stdout: '', stderr: '' } } : { failed: partsOf(error) });
    }
    Atomics.add(returned, 0, 1);
    Atomics.notify(returned, 0);
    return;
  }
  const child = children.get(id);
  if (!child) {
    if (number) tell(id, { number, error: { message: 'Channel closed', code: 'ERR_IPC_CHANNEL_CLOSED' } });
    return;
  }
  if (taken) child.taken[out]?.(taken);
  if (input !== undefined) { if (input === null) child.stdin?.end(); else child.stdin?.write(input); }
  if (number) child.send(send, (error) => tell(id, { number, error: error && partsOf(error) }));
});
