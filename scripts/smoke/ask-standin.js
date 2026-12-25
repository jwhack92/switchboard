'use strict';

// The stand-in for claude in ask-notes.js: with --system-prompt it answers questions about notes, as
// `claude -p` does over stream-json, and it is claude-standin.js for everything else.
//
// What the question has in it decides: "slowly": it comes to no end. "nowhere": the notes do not
// answer it. "limit": it fails. Else the answer names the first line of the first note that has "red".

const fs = require('fs');
const path = require('path');

const [runDir, word, ...args] = process.argv.slice(2);
if (!args.includes('--system-prompt')) require('./claude-standin');
else {
  // As the other one, so that the run finds and ends it.
  fs.writeFileSync(path.join(runDir, `${process.pid}.json`), JSON.stringify({ pid: process.pid, word, sessionId: null, isStats: false, args, cwd: process.cwd() }));
  const say = (event) => process.stdout.write(`${JSON.stringify(event)}\n`);
  const piece = (text) => say({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } });
  const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

  async function answer(message) {
    const question = /<question-\w+>\n([^]*?)\n<\/question-/.exec(message)?.[1] || '';
    const [, file = 'nothing.md', lines = ''] = /\nFile: (.+)\n([^]*?)<\/note-/.exec(message) || [];
    const n = /^(\d+): .*red/m.exec(lines)?.[1] || 1;
    if (question.includes('limit')) {
      say({ type: 'result', subtype: 'error_during_execution', is_error: true, result: 'The harbor is closed for today.' });
      return;
    }
    const whole = question.includes('nowhere')
      ? 'NOT IN THE NOTES\nThey do not say anything about that.'
      : `The gate is **red**. You asked: ${question}\n\n${'It was painted in spring.\n\n'.repeat(40)}Sources:\n- ${file}:${n}\n`;
    if (question.includes('slowly')) { piece('The gate is'); return; }
    for (let at = 0; at < whole.length; at += 120) { piece(whole.slice(at, at + 120)); await wait(60); }
    say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: whole }] } });
    say({ type: 'result', subtype: 'success', is_error: false, result: whole });
  }

  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (text) => {
    buffer += text;
    for (let at; (at = buffer.indexOf('\n')) >= 0;) {
      const line = buffer.slice(0, at);
      buffer = buffer.slice(at + 1);
      if (line.trim()) answer(JSON.parse(line).message.content);
    }
  });
  process.stdin.on('end', () => process.exit(0));
}
