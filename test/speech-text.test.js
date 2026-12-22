const test = require('node:test');
const assert = require('node:assert/strict');

const {
  wordsForSeconds,
  speakableFromEntry,
  extractSpeakable,
  stripForSpeech,
  extractiveSummary,
  fitOrSummarize,
  wordCount,
} = require('../public/speech-text');

// Measured over a real 623-entry transcript: every assistant entry carries
// exactly one content block — 262 tool_use, 195 thinking, 166 text. Only text is
// speakable, which is what these pin.

const textEntry = (s) => ({ type: 'assistant', message: { content: [{ type: 'text', text: s }] } });
const thinkingEntry = (s) => ({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: s }] } });
const toolEntry = () => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } });

test('only text blocks are speakable', () => {
  assert.equal(speakableFromEntry(textEntry('hello there')), 'hello there');
  assert.equal(speakableFromEntry(thinkingEntry('internal reasoning')), '');
  assert.equal(speakableFromEntry(toolEntry()), '');
  assert.equal(speakableFromEntry({ type: 'user', message: { content: 'hi' } }), '');
  assert.equal(speakableFromEntry(null), '');
});

test('a turn concatenates its text blocks and drops the rest', () => {
  const turn = [textEntry('First part.'), thinkingEntry('hmm'), toolEntry(), textEntry('Second part.')];
  assert.equal(extractSpeakable(turn), 'First part.\n\nSecond part.');
});

test('a turn that is all tools and thinking yields nothing to say', () => {
  assert.equal(extractSpeakable([thinkingEntry('a'), toolEntry(), toolEntry()]), '');
});

test('fenced code is removed entirely', () => {
  const t = 'Here is the fix.\n\n```js\nconst x = 1;\nfoo(x);\n```\n\nThat should do it.';
  const out = stripForSpeech(t);
  assert.ok(!out.includes('const x'), 'code body must not be spoken');
  assert.ok(out.includes('Here is the fix.'));
  assert.ok(out.includes('That should do it.'));
});

test('an unterminated fence (mid-stream) does not leak code', () => {
  const out = stripForSpeech('Applying it now.\n\n```js\nconst half = tru');
  assert.ok(!out.includes('const half'));
  assert.ok(out.includes('Applying it now.'));
});

test('inline code keeps its words but loses the backticks', () => {
  const out = stripForSpeech('Call `refreshFolder` when it changes.');
  assert.ok(!out.includes('`'));
  assert.ok(out.includes('refreshFolder'));
});

test('paths and file references are not read character by character', () => {
  const out = stripForSpeech('See public/app.js:511 and C:\\Users\\alice\\thing.txt for detail.');
  assert.ok(!out.includes('app.js'), 'file name should be replaced: ' + out);
  assert.ok(!out.includes('C:\\'), 'windows path should be replaced: ' + out);
  assert.ok(/that file|that path/.test(out));
});

test('markdown furniture is stripped without mangling the sentence', () => {
  const out = stripForSpeech('## Heading\n\n- **bold point** here\n- another');
  assert.ok(!out.includes('#'));
  assert.ok(!out.includes('**'));
  assert.ok(out.includes('bold point here'));
});

test('a spoken window converts to a word budget at ~150wpm', () => {
  assert.equal(wordsForSeconds(30), 75);
  assert.equal(wordsForSeconds(60), 150);
  assert.equal(wordsForSeconds(0), 0);
  assert.equal(wordsForSeconds(undefined), 0);
});

test('extractive summary stops on a sentence boundary, never mid-sentence', () => {
  const text = 'One two three four five. Six seven eight nine ten. Eleven twelve thirteen.';
  const out = extractiveSummary(text, 7);
  assert.equal(out, 'One two three four five.');
  assert.ok(!out.endsWith('Six'), 'must not cut mid-sentence');
});

test('a first sentence over budget is returned whole rather than chopped', () => {
  const text = 'This single opening sentence is definitely longer than the tiny budget allows.';
  const out = extractiveSummary(text, 3);
  assert.equal(out, text, 'half a sentence communicates nothing');
});

test('text already within budget is returned in full', () => {
  const text = 'Short enough.';
  assert.equal(extractiveSummary(text, 75), 'Short enough.');
});

test('nothing speakable yields nothing, not punctuation', () => {
  assert.equal(extractiveSummary('```\ncode only\n```', 75), '');
  assert.equal(stripForSpeech(''), '');
});

test('fitOrSummarize speaks short prose directly and defers long prose', () => {
  const short = fitOrSummarize('A brief answer.', 75);
  assert.equal(short.needsSummary, false);
  assert.equal(short.speak, 'A brief answer.');

  const long = fitOrSummarize(Array.from({ length: 200 }, (_, i) => 'word' + i).join(' '), 75);
  assert.equal(long.needsSummary, true);
  assert.equal(long.speak, null, 'a truncation must not masquerade as the answer');
  assert.ok(wordCount(long.clean) > 75, 'the full text is handed on for summarizing');
});

test('a code-only turn needs no summary and says nothing', () => {
  const r = fitOrSummarize('```js\nconst a = 1;\n```', 75);
  assert.equal(r.needsSummary, false);
  assert.equal(r.speak, '');
});

test('a key or a password is not read aloud', () => {
  const key = 'x7Qp'.repeat(8);
  for (const secret of [
    `sk-ant-api03-${key}`, `ghp_${key}`, `github_pat_${key}`, `xoxb-1234-${key}`, 'AKIAABCDEFGHIJKLMNOP', `eyJhbGciOi.${key}.${key}`,
    `Bearer ${key}`, 'API_KEY=hunter22x', 'password: hunter22x', '"client_secret": "hunter22x"',
    'postgres://admin:hunter22x@db.example.invalid/main', 'https://example.invalid/reset?token=hunter22x',
    `-----BEGIN RSA PRIVATE KEY-----\n${key}\n${key}\n-----END RSA PRIVATE KEY-----`,
  ]) {
    for (const text of [`I found ${secret} in the file. It works.`, `I found \`${secret}\` in the file. It works.`]) {
      const out = stripForSpeech(text);
      assert.doesNotMatch(out, /hunter22x|x7Qp|AKIA|admin/, `${text} -> ${out}`);
      assert.match(out, /^I found .* in the file\. It works\.$/, out);
    }
  }
  const prose = 'The token: a short word. The secret is that 128 tests pass in 2026, password reset included. See session-restore-runner.';
  assert.equal(stripForSpeech(prose), prose);
});

test('a link is not read character by character', () => {
  assert.equal(stripForSpeech('See https://example.invalid/a/b?c=1. Then go on (http://localhost:3000/).'), 'See that link. Then go on (that link).');
});

test('code between tildes, in a longer fence or in a quote is not read aloud', () => {
  for (const code of ['~~~js\nconst x = 1;\n~~~', '````md\n```js\nconst x = 1;\n```\nconst y;\n````', '> ```js\n> const x = 1;\n> ```', '```js\r\nconst x = 1;\r\n```\r', '~~~\nconst x = 1;']) {
    const out = stripForSpeech(`Before.\n\n${code}\n${code.startsWith('~~~\n') ? '' : '\nAfter.'}`);
    assert.doesNotMatch(out, /const/, code);
    assert.match(out, /^Before\./);
    if (!code.startsWith('~~~\n')) assert.match(out, /After\.$/, `${code} -> ${out}`);
  }
});

test('a point inside a number or a name does not cut a sentence, and nothing before it is lost', () => {
  assert.equal(extractiveSummary('Version 1.2 is out. It needs Node.js 22.12 or later. Nothing else changed for you.', 12),
    'Version 1.2 is out. It needs Node.js 22.12 or later.');
});

test('text without spaces between its words is measured too, and cut at its own full stops', () => {
  const sentence = '修正が完了しました。';
  const fit = fitOrSummarize(sentence.repeat(60), 75);
  assert.equal(fit.needsSummary, true, 'about two minutes of speech do not fit into 30 seconds');
  assert.equal(extractiveSummary(sentence.repeat(60), 10), sentence + ' ' + sentence);
  assert.equal(fitOrSummarize(sentence, 75).speak, sentence);
});

test('web addresses are not spelled out', () => {
  assert.equal(stripForSpeech('It is at https://github.com/a/b/pull/12#issue-3. See <http://localhost:3000/x?y=1> too.'),
    'It is at that link. See that link too.');
  assert.equal(stripForSpeech('See [the request](https://example.com/a_(b)).').includes('example'), false);
});

test('a relative path is one file, not its folders one by one', () => {
  assert.equal(stripForSpeech('I changed `public/js/speech.js:12` and test/a-b.test.js, and/or both.'),
    'I changed that file and that file, and/or both.');
});

test('a file with a date in its name is a file, and a long key with a slash in it is not read', () => {
  assert.equal(stripForSpeech('See plans/2026-12-22-voice-merge.md:7. Then go on.'), 'See that file. Then go on.');
  assert.doesNotMatch(stripForSpeech(`The key is ${'x7Qp/'.repeat(8)}abc.x7Qp today.`), /x7Qp/);
});

test('the items of a list inside a list are read, code is not', () => {
  assert.equal(stripForSpeech('- One\n    - Two\n    1. Three\n\nAnd:\n\n    const x = 1;\n\nEnd.'),
    'One. Two. 1. Three. And: End.');
});

test('a heading and the items of a list are sentences of their own', () => {
  const list = '## Done\n\n' + Array.from({ length: 30 }, (_, i) => `- Item ${i} is repaired now`).join('\n');
  assert.equal(extractiveSummary(list, 12), 'Done. Item 0 is repaired now. Item 1 is repaired now.');
});

test('the number of an item is not left standing alone at the end', () => {
  assert.equal(extractiveSummary('1. Open the gate now\n2. Close the gate again\n3. Paint it', 6), '1. Open the gate now.');
});

test('a table is read as its cells, without the lines between them', () => {
  assert.equal(stripForSpeech('Result:\n\n| Test | Time |\n|------|:----:|\n| unit | 3 s |\n\nAll pass.'),
    'Result: Test, Time. unit, 3 s. All pass.');
  assert.equal(stripForSpeech('Use a | b here.'), 'Use a | b here.');
});

test('a long run of short words with points between them does not hold up the page', () => {
  const start = performance.now();
  stripForSpeech('a.'.repeat(50000));
  assert.ok(performance.now() - start < 2000, 'it took 8 s when a link could begin with a name of any length');
});
