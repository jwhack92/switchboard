'use strict';

/**
 * --part 2/6: the second of six parts of the second set, each on a computer of its own. Asked before each
 * set, says whether it is in there. The first set takes a quarter of the time: it is a part alone.
 */
function partOf(argv) {
  const at = argv.indexOf('--part');
  if (at < 0) return () => true;
  const [, part, parts] = (/^(\d+)\/(\d+)$/.exec(argv[at + 1]) || []).map(Number);
  if (!(parts >= 2 && part >= 1 && part <= parts)) throw new Error('--part needs a part and how many there are, like 2/6');
  let set = -1;
  return () => { set++; return part === (set ? 2 + ((set - 1) % (parts - 1)) : 1); };
}

module.exports = { partOf };
