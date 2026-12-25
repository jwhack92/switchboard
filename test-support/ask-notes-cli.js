'use strict';
// Stands in for the two programs that ask-notes-*.js start: `claude -p` with stream-json both ways, and
// the search tool of a knowledge folder (python -X utf8 <tool> find "<question>"). No model, no network.
//
//   node ask-notes-cli.js claude <the arguments of claude>   what it does is said by a word in the question
//   node ask-notes-cli.js -X utf8 <tool> find <question>     prints what the file <tool> has, %Q for the question

const fs = require('fs');
const path = require('path');

const say = (event) => process.stdout.write(JSON.stringify(event) + '\n');
const text = (words) => say({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: words }] } });
const piece = (words) => say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: words } } });
const done = (more) => say({ type: 'result', subtype: 'success', is_error: false, ...more });

function claude() {
  let asked = 0;
  require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
    asked += 1;
    const { content } = JSON.parse(line).message;
    const question = /<question-(\w+)>\n([^]*?)\n<\/question-\1>/.exec(content)[2];
    if (question.includes('dies')) { process.stderr.write('out of memory\n'); process.exit(3); }
    if (question.includes('hangs')) return;
    if (question.includes('begins')) { piece('The first half'); return; }
    const answer = `Question ${asked}, ${content.includes('<before-') ? 'with' : 'without'} what was before.`;
    const whole = `${answer}\n\nSources:\n- a.md:2\n- a.md:99\n- other.md:1`;
    for (let at = 0; at < whole.length; at += 7) piece(whole.slice(at, at + 7));
    text(whole);
    done();
  }).on('close', () => process.exit(0));
}

if (process.argv[2] === 'claude') claude();
else {
  const [tool, verb, question, ...more] = process.argv.slice(4);
  if (verb !== 'find' || more.length) { process.stderr.write('one question, please\n'); process.exit(2); }
  const script = fs.readFileSync(tool, 'utf8');
  if (script.startsWith('exit ')) process.exit(Number(script.slice(5)));
  if (script.startsWith('wait')) setTimeout(() => {}, 60000);
  else process.stdout.write(script.replaceAll('%Q', JSON.stringify(question)).replaceAll('%CWD', path.basename(process.cwd())).replaceAll('%COLOR', process.env.NO_COLOR || ''));
}
