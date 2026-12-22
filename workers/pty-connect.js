'use strict';
// The worker half of pty-spawn.js: node-pty's connect(), which waits for
// Windows to create the program. It lives as long as the app, because the exit
// of every program it started is reported through it.
const { parentPort, workerData } = require('worker_threads');
const { take, release } = require('../native-lock');
const native = require(workerData.utilsPath).loadNativeModule('conpty').module;

/**
 * Holds the lock while connect looks up its terminal, and not for the seconds
 * that follow: connect reads the environment right after the lookup, and
 * reading its first entry is what lets go here.
 */
function connect(own, [id, commandLine, cwd, env, useConptyDll], onExit) {
  let held = take(workerData.lock);
  const letGo = () => {
    if (held) release(workerData.lock);
    held = false;
  };
  const [first] = env;
  if (env.length) Object.defineProperty(env, 0, { get() { letGo(); return first; } });
  try {
    return own.connect(id, commandLine, cwd, env, useConptyDll, onExit);
  } finally {
    letGo();
  }
}

parentPort.on('message', ({ id, args, file }) => {
  const started = performance.now();
  const answer = (message) => parentPort.postMessage({ id, ms: performance.now() - started, ...message });
  try {
    // file: the terminal's own copy of the native part (pty-natives.js).
    const { pid } = connect(file ? require(file) : native, args, (exitCode) => parentPort.postMessage({ id, type: 'exit', exitCode }));
    answer({ type: 'connected', pid });
  } catch (error) {
    answer({ type: 'failed', message: String((error && error.message) || error) });
  }
});
