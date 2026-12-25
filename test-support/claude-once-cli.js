'use strict';
// Stands in for one `claude -p` that claude-once.js starts. No model, no network. What it does is said by a
// word in the title of the session it is asked about; what it was given comes back in its answer.
//
//   node claude-once-cli.js <the arguments of claude>

const say = (event) => process.stdout.write(JSON.stringify(event) + '\n');
let given = '';
process.stdin.setEncoding('utf8').on('data', (piece) => { given += piece; }).on('end', async () => {
  const lines = given.split('\n').filter(Boolean);
  const { content } = JSON.parse(lines[0]).message;
  const title = /Title: (.*)/.exec(content)?.[1] || '';
  if (title.includes('dies')) process.exit(3);
  if (title.includes('hangs')) { setTimeout(() => {}, 60_000); return; }
  if (title.includes('refused')) {
    say({ type: 'assistant', error: 'authentication_failed', message: { content: [{ type: 'text', text: 'Not logged in. Please run /login' }] } });
    say({ type: 'result', is_error: true, total_cost_usd: 0 });
    return;
  }
  if (title.includes('late')) await new Promise((resolve) => setTimeout(resolve, 500));
  const text = title.includes('chats') ? 'Here is what I think.'
    : JSON.stringify({ where: `About ${title}`, now: process.cwd(), next: String(lines.length), args: process.argv.slice(2), notes: process.env.CLAUDE_CODE_DISABLE_CLAUDE_MDS });
  const usage = { input_tokens: 100, cache_read_input_tokens: 20, cache_creation_input_tokens: 10, output_tokens: 1 };
  say({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text }], usage } });
  say({ type: 'result', is_error: false, usage: { ...usage, output_tokens: 40 }, total_cost_usd: 0.0004 });
  if (/stays|late/.test(title)) setTimeout(() => {}, 60_000);
});
