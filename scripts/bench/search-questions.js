'use strict';
// How often the search finds what one means, and how long an answer takes:
//   node scripts/bench/search-questions.js            400 sessions, 40,000 messages, some seconds
//   node scripts/bench/search-questions.js --missed   also the questions whose answer does not come first
// The questions: test-support/search-year.js. The times leave out the way between the threads.

const { askYear } = require('../../test-support/ask-year');

askYear({ messages: 100, times: 7 }).then(({ messages, ways }) => {
  console.log(`${messages.toLocaleString('en-US')} messages`);
  for (const [name, asked] of Object.entries(ways)) {
    const ms = asked.map((one) => one.ms).sort((a, b) => a - b);
    const at = (part) => ms[Math.min(ms.length - 1, Math.floor(ms.length * part))].toFixed(1);
    const count = (fits) => String(asked.filter(fits).length).padStart(3);
    console.log(`${name.padEnd(11)}${count(() => true)} questions, first ${count((one) => one.place === 0)}, in the first five ${count((one) => one.place >= 0 && one.place < 5)}, not found ${count((one) => one.place < 0)}; `
      + `median ${at(0.5)} ms, nine of ten ${at(0.9)} ms, longest ${at(1)} ms`);
    if (process.argv.includes('--missed')) for (const one of asked) if (one.place !== 0) console.log(`    ${one.q}: ${one.place < 0 ? 'not found' : `place ${one.place + 1}`}, ${one.found} found`);
  }
}, (err) => { console.error(err.message); process.exitCode = 1; });
