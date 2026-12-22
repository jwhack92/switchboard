'use strict';
// git-status.js: reads `git status --porcelain=v2 -z`, which says of each file
// also what the index has of it. git.js parses the older form everywhere else, so
// this turns one into the other and keeps the rest beside it.
//
//   asOlder(text) → { text, inIndex }
//
// text: the same list as --porcelain=v1 -z gives it. inIndex: path → "mode mode id
// id", of the last commit and of the index, for each tracked file. With it
// somebody can tell whether what is staged is still what was in a list
// (git-commit.js), and it comes from the same look as the list itself.

const FIELDS = { 1: 8, 2: 9 }; // before the path, by the first letter of a line

function asOlder(output) {
  const records = String(output || '').split('\0');
  const older = [];
  const inIndex = new Map();
  for (let i = 0; i < records.length; i += 1) {
    const record = records[i];
    const kind = record[0];
    if (kind === '?' || kind === '!') { older.push(`${kind}${kind} ${record.slice(2)}`); continue; }
    if (kind !== '1' && kind !== '2' && kind !== 'u') continue;
    const count = FIELDS[kind] || 10;
    const parts = record.split(' ');
    const name = parts.slice(count).join(' ');
    if (!name) continue; // cut short
    older.push(`${parts[1].replace(/\./g, ' ')} ${name}`);
    if (kind === '2' && i + 1 < records.length) older.push(records[i += 1]); // the old name
    if (kind !== 'u') inIndex.set(name, [parts[3], parts[4], parts[6], parts[7]].join(' '));
  }
  return { text: older.map(record => record + '\0').join(''), inIndex };
}

module.exports = { asOlder };
