'use strict';
// Reads the agents of the sessions whose Agents page is open (agents-read.js).
// A thread of its own, started and ended by agents-page.js in the root.
//
//   main -> worker  { type: 'open', ask, id, dir, run, task } the list from the start; run, task: that workflow or agent first
//                   { type: 'changed', id, names }      files below dir that were written, '' for its own transcript
//                   { type: 'find', ask, id, text }     answers the keys
//                   { type: 'texts', ask, id, key }     { task, answer }
//                   { type: 'more', ask, id, key, from } see readMore()
//                   { type: 'workflow', ask, id, run }  see workflowOf()
//                   { type: 'close', id }
//   worker -> main  { type: 'answer', ask, answer }     { error } when it could not be read
//                   { type: 'agents', id, agents, gone, runs, isPart } what is new, different or no longer there

const { parentPort } = require('worker_threads');
const { createAgentsOf, readTexts, readMore } = require('../agents-read');

const NO_FILE = 'This agent has no conversation in the folder of the session.';
const NO_RUN = 'This workflow is not in the folder of the session.';
const sessions = new Map(); // id -> createAgentsOf()

async function answerTo(msg) {
  let session = sessions.get(msg.id);
  if (msg.type === 'open') {
    if (!session) sessions.set(msg.id, session = createAgentsOf({ dir: msg.dir, send: (news) => parentPort.postMessage({ type: 'agents', id: msg.id, ...news }) }));
    return session.open(undefined, { run: msg.run, task: msg.task });
  }
  if (msg.type === 'find') return session ? session.find(msg.text) : [];
  if (msg.type === 'workflow') return await session?.workflowOf(msg.run) || { error: NO_RUN };
  // Looked up in what is in the folder, never made into a path (session-agents.js).
  const file = session?.fileOf(msg.key);
  if (!file) return { error: NO_FILE };
  return msg.type === 'texts' ? readTexts(file) : readMore(file, msg.from);
}

parentPort.on('message', async (msg) => {
  if (msg.type === 'close') {
    sessions.get(msg.id)?.close();
    sessions.delete(msg.id);
  } else if (msg.type === 'changed') {
    sessions.get(msg.id)?.changed(msg.names).catch(() => {}); // the next change tells
  } else {
    let answer;
    try { answer = await answerTo(msg); } catch (err) { answer = { error: err.code === 'ENOENT' ? NO_FILE : err.message }; }
    parentPort.postMessage({ type: 'answer', ask: msg.ask, answer });
  }
});
