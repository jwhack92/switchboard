'use strict';
// terminal-holder-talk.js: what the app (terminal-holder-client.js) and the
// process that keeps its terminals (terminal-holder.js) have in common: the
// frames they speak in, the proof that the other one knows the secret, and the
// files in their folder, <userData>/terminals.
//
// The two can be of different versions: a holder that was started before an
// update goes on. So the greeting, `hello`, `endAll` and `leave` stay as they are for
// good. Anything else may change with PROTOCOL.
//
// A frame: u32 LE length of what follows the type, u8 type, that many bytes.
//   JSON_FRAME    { type, ... }
//   OUTPUT_FRAME  output of a terminal, SCREEN_FRAME a screen the app has drawn:
//                 u8 length of the key, key, f64 LE number of the first byte, UTF-8
//
// The greeting: app { who, nonce }, holder { holder, nonce, proof }, app { app,
// proof }, holder { hello } or { in use }. The holder proves itself first: after
// it has ended somebody else can take its pipe name, and nothing that is typed
// may go there. The secret itself is never sent.

const crypto = require('crypto');
const fs = require('fs');
const fsp = require('fs/promises');
const os = require('os');
const path = require('path');
const { writeWhole } = require('./write-whole');

const PROTOCOL = 1;
const JSON_FRAME = 1;
const OUTPUT_FRAME = 2;
const SCREEN_FRAME = 3;
const HEAD_BYTES = 5;
const MAX_FRAME = 8 * 1024 * 1024;
/** For a peer that has not proven itself: its greeting is far smaller. */
const MAX_GREETING = 1024;
const MAX_NOTE = 64 * 1024;
const MAX_SCREEN = 4 * 1024 * 1024;
/** Who has not finished the greeting by then is dropped. */
const GREET_MS = 5000;

function frame(type, bytes) {
  const made = Buffer.allocUnsafe(HEAD_BYTES + bytes.length);
  made.writeUInt32LE(bytes.length, 0);
  made[4] = type;
  bytes.copy(made, HEAD_BYTES);
  return made;
}

const jsonFrame = (message) => frame(JSON_FRAME, Buffer.from(JSON.stringify(message)));

function bytesFrame(type, key, at, bytes) {
  const name = Buffer.from(key);
  const made = Buffer.allocUnsafe(HEAD_BYTES + 9 + name.length + bytes.length);
  made.writeUInt32LE(made.length - HEAD_BYTES, 0);
  made[4] = type;
  made[5] = name.length;
  name.copy(made, 6);
  made.writeDoubleLE(at, 6 + name.length);
  bytes.copy(made, 14 + name.length);
  return made;
}

function readBytes(payload) {
  const start = 1 + payload[0] + 8;
  if (!(payload.length >= start)) throw new Error('a frame is too short');
  const at = payload.readDoubleLE(start - 8);
  if (!Number.isSafeInteger(at) || at < 0) throw new Error('a frame has no number');
  return { key: payload.toString('utf8', 1, start - 8), at, bytes: payload.subarray(start) };
}

function readJson(payload) {
  let message = null;
  // JSON.parse quotes the text in its error, and that could be something typed.
  try { message = JSON.parse(payload.toString('utf8')); } catch {}
  if (!message || typeof message.type !== 'string') throw new Error('a frame is no message');
  return message;
}

/**
 * Cuts what arrives into frames: onFrame(type, payload), in push(). push throws
 * on a frame that is longer than `limit`, before it has been read.
 */
function createFrameReader(onFrame, limit) {
  let parts = [];
  let have = 0;
  let length = null; // of the frame that is arriving, once its head is there
  const reader = {
    limit,
    stopped: false,
    push(chunk) {
      parts.push(chunk);
      have += chunk.length;
      while (!reader.stopped && have >= HEAD_BYTES + (length || 0)) {
        if (parts.length > 1) parts = [Buffer.concat(parts, have)];
        const [bytes] = parts;
        if (length === null) {
          length = bytes.readUInt32LE(0);
          if (length > reader.limit) throw new Error(`a frame of ${length} bytes is too long`);
          continue;
        }
        const end = HEAD_BYTES + length;
        parts = [bytes.subarray(end)];
        have -= end;
        length = null;
        onFrame(bytes[4], bytes.subarray(HEAD_BYTES, end));
      }
    },
    stop() { reader.stopped = true; parts = []; have = 0; },
  };
  return reader;
}

const newSecret = () => crypto.randomBytes(32).toString('hex');
const newNonce = newSecret;
const isNonce = (value) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

/** who: 'holder' or 'app', so that neither can be given its own proof back. */
const proofOf = (secret, who, appNonce, holderNonce) => crypto.createHmac('sha256', Buffer.from(secret, 'hex'))
  .update(`${who} ${appNonce} ${holderNonce}`).digest('hex');

const isProof = (given, right) => isNonce(given) && crypto.timingSafeEqual(Buffer.from(given, 'hex'), Buffer.from(right, 'hex'));

/** A new name to listen on. Off Windows a socket in a folder of its own: only this user gets into it, and such a path may have some 100 characters. */
function newAddress(platform = process.platform) {
  if (platform === 'win32') return `\\\\.\\pipe\\switchboard-${crypto.randomBytes(16).toString('hex')}`;
  return path.join(fs.mkdtempSync(path.join(process.env.XDG_RUNTIME_DIR || os.tmpdir(), 'swb-')), 's');
}

function makeFolder(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (process.platform !== 'win32') fs.chmodSync(dir, 0o700);
}

const forThisUser = {
  writeFileSync: (file, text) => fs.writeFileSync(file, text, { mode: 0o600 }),
  renameSync: fs.renameSync,
  unlinkSync: fs.unlinkSync,
};
const writeJson = (file, value) => writeWhole(file, JSON.stringify(value), forThisUser);
function readJsonFile(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** What was started at that time ended with an earlier run of the computer. Its number may be somebody else's now. */
const isBeforeBoot = (ms) => ms < Date.now() - os.uptime() * 1000;

const stateFile = (dir) => path.join(dir, 'holder.json');
/**
 * { protocol, version, pid, startedAt, pipe, secret } of the holder that was started
 * last. It may have ended. Null only when there is no such file: whoever takes a file
 * that cannot be read for "no holder" starts a second one, and nobody finds the first
 * again. So everything else throws.
 */
function readState(dir) {
  const file = stateFile(dir);
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`holder.json cannot be read (${error.code}).`);
  }
  let state = null;
  try { state = JSON.parse(text); } catch {}
  if (state && typeof state.pipe === 'string' && isNonce(state.secret)) return state;
  // A power cut can leave such a file. It is older than this run of the computer then, and so was its holder.
  if (isBeforeBoot(fs.statSync(file).mtimeMs)) return null;
  throw new Error('holder.json is damaged.');
}
const writeState = (dir, state) => writeJson(stateFile(dir), state);
function removeState(dir, pipe) {
  try {
    if (readState(dir)?.pipe === pipe) fs.unlinkSync(stateFile(dir)); // else of another one that came later
  } catch { /* it stays, and names a holder that has ended */ }
}

/**
 * An app that ends all terminals at its quit cannot wait long for a holder that does
 * not answer. It leaves this file then, and the holder looks for it when a connection
 * ends. Of another holder's pipe it means nothing.
 */
const endFile = (dir) => path.join(dir, 'end.json');
const askToEnd = (dir, pipe) => writeJson(endFile(dir), { pipe });
/** Whether all terminals of the holder at this pipe are to end. Said once. */
function takeEndAsked(dir, pipe) {
  if (readJsonFile(endFile(dir))?.pipe !== pipe) return false;
  try { fs.unlinkSync(endFile(dir)); } catch {}
  return true;
}

/**
 * Terminals that ended while no app was there, and whose holder has ended since: a
 * file for each, { key, ..., exit, from, output, screen }, which goes when the app has
 * taken it. One file for all would be read and written anew for each of them.
 */
const endedFolder = (dir) => path.join(dir, 'ended');
const endedFile = (dir, key) => path.join(endedFolder(dir), `${key}.json`);
const ENDED = /^([\w-]{1,64})\.json$/;
const MAX_ENDED = 100;
/** Output that nobody has come back for by then is not shown any more, only deleted. */
const ENDED_KEPT_MS = 7 * 24 * 60 * 60 * 1000;
/** For all screens together. The next ones are drawn from the end of their output. */
const MAX_ENDED_SCREENS = 32 * 1024 * 1024;

/** The holder's last work. Throws what the last one that failed threw, after it has tried all. */
function writeEnded(dir, list) {
  const newest = [...list].sort((a, b) => b.exit.endedAt - a.exit.endedAt).slice(0, MAX_ENDED);
  let room = MAX_ENDED_SCREENS;
  let failed = null;
  makeFolder(endedFolder(dir));
  for (const { screen, ...ended } of newest) {
    room -= screen ? screen.data.length : 0;
    try { writeJson(endedFile(dir, ended.key), { ...ended, screen: screen && room >= 0 ? screen : null }); } catch (error) { failed = error; }
  }
  if (failed) throw failed;
}

/** Those that are not in `known`, one file at a time: together they can be some ten MB. */
async function readEnded(dir, known = new Set()) {
  const list = [];
  for (const { key, file } of await clearEnded(dir)) {
    if (known.has(key)) continue;
    let ended = null;
    try { ended = JSON.parse(await fsp.readFile(file, 'utf8')); } catch (error) {
      if (!(error instanceof SyntaxError)) continue; // held by somebody, or taken just now
    }
    if (ended?.key === key && ended.exit) list.push(ended); else await fsp.unlink(file).catch(() => {});
  }
  return list;
}

async function dropEnded(dir, key) {
  await fsp.rm(endedFile(dir, key), { force: true });
  await fsp.rmdir(endedFolder(dir)).catch(() => {}); // when it was the last one
}

/** Deletes what is too old or too much, with all: true everything. A promise of the others: [{ key, file }] */
async function clearEnded(dir, { all = false } = {}) {
  const names = await fsp.readdir(endedFolder(dir)).catch(() => []);
  const files = await Promise.all(names.map(async (name) => {
    const file = path.join(endedFolder(dir), name);
    return { key: ENDED.exec(name)?.[1], file, at: await fsp.stat(file).then(({ mtimeMs }) => mtimeMs, () => 0) };
  }));
  files.sort((a, b) => b.at - a.at);
  // Without a key: what a write that was broken off has left.
  const stays = files.filter(({ key, at }, i) => !all && key && i < MAX_ENDED && at > Date.now() - ENDED_KEPT_MS);
  await Promise.all(files.filter((file) => !stays.includes(file)).map(({ file }) => fsp.unlink(file).catch(() => {})));
  if (names.length && !stays.length) await fsp.rmdir(endedFolder(dir)).catch(() => {});
  return stays;
}

function isAlive(pid) {
  if (!(pid > 0)) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}

module.exports = {
  PROTOCOL, JSON_FRAME, OUTPUT_FRAME, SCREEN_FRAME, MAX_FRAME, MAX_GREETING, MAX_NOTE, MAX_SCREEN, GREET_MS,
  jsonFrame, bytesFrame, readBytes, readJson, createFrameReader,
  isBeforeBoot, newSecret, newNonce, isNonce, proofOf, isProof, newAddress,
  makeFolder, readState, writeState, removeState, askToEnd, takeEndAsked, readEnded, writeEnded, dropEnded, clearEnded, ENDED_KEPT_MS, MAX_ENDED_SCREENS, isAlive,
};
