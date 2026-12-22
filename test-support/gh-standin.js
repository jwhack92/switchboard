'use strict';
// gh-standin.js: a stand-in for gh in the tests. It asks nobody: it writes down how it
// was called, and answers what the test has put into its folder. With `require` it is
// what a test makes and reads; started as a program it is gh.
//
//   answers.json  [{ has: [words of the call], out, err, code, times }], the first that fits
//   calls.jsonl   { args, input, cwd } of each call

const fs = require('fs');
const path = require('path');

if (require.main === module) {
  const [dir, ...args] = process.argv.slice(2);
  const input = args.includes('--input') ? fs.readFileSync(0, 'utf8') : '';
  fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify({ args, input, cwd: process.cwd() }) + '\n');
  const answers = JSON.parse(fs.readFileSync(path.join(dir, 'answers.json'), 'utf8'));
  const one = answers.find(({ has, times = Infinity }) => times > 0 && has.every((word) => args.includes(word)));
  if (one?.times) { one.times -= 1; fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify(answers)); }
  const { out = '', err = one ? '' : `no answer for ${args.join(' ')}`, code = one ? 0 : 1 } = one || {};
  process.stdout.write(typeof out === 'string' ? out : JSON.stringify(out));
  process.stderr.write(err);
  process.exitCode = code;
}

/** { gh, says(answers), calls() }: gh is createGh() of gh-run.js with this program. */
function ghStandin(dir) {
  const { createGh } = require('../gh-run');
  const { runGit } = require('../git-child');
  fs.mkdirSync(dir, { recursive: true });
  const calls = path.join(dir, 'calls.jsonl');
  return {
    gh: createGh({ find: () => process.execPath, home: dir, run: (file, args, options, done) => runGit(file, [__filename, dir, ...args], options, done) }),
    says: (answers) => fs.writeFileSync(path.join(dir, 'answers.json'), JSON.stringify(answers)),
    calls: () => (fs.existsSync(calls) ? fs.readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []),
  };
}

module.exports = { ghStandin };
