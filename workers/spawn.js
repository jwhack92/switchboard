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

function begin(id, kind, file, args, options) {
  if (kind === 'execFile') {
    const child = childProcess.execFile(file, args, options, (error, stdout, stderr) => tell(id, { answer: { error: error && partsOf(error), stdout, stderr } }));
    child.stdin?.on('error', () => {}); // it has ended without a look at it
    child.stdin?.end();
    return;
  }
  // Electron says this for a fork of the main thread; here it is said, so that no window opens.
  const asNode = kind === 'fork' && process.versions.electron ? { env: { ...(options.env || process.env), ELECTRON_RUN_AS_NODE: '1' } } : {};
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
  children.set(id, child);
  tell(id, { pid: child.pid });
  for (const out of ['stdout', 'stderr']) child[out]?.on('data', (chunk) => tell(id, { out, chunk }));
  child.stdin?.on('error', (error) => tell(id, { inputError: partsOf(error) }));
  if (kind === 'fork') child.on('message', (said) => tell(id, { said }));
  child.on('exit', (code, signal) => tell(id, { exit: [code, signal] }));
  child.on('close', (code, signal) => { children.delete(id); tell(id, { close: [code, signal] }); });
}

port.on('message', ({ id, start, file, args, options, input, send, number }) => {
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
  if (input !== undefined) { if (input === null) child.stdin?.end(); else child.stdin?.write(input); }
  if (number) child.send(send, (error) => tell(id, { number, error: error && partsOf(error) }));
});
