'use strict';

// Holds the app back to a part of the speed: the main thread of each of its processes gets no more than one
// n-th of a processor, in slices of 3 ms or more, as on a slower computer. Its other threads stay as they are, but one that is
// begun meanwhile by a thread that is held shares its part.
// Needs Linux with the first version of control groups, and the rights of root.

const fs = require('fs');
const path = require('path');

const ROOT = '/sys/fs/cgroup/cpu';
const NAME = 'switchboard-bench-';
const SLICE_US = 1000; // Linux takes no shorter one
const PERIOD_US = 3000;

/** Answers a function that takes the limits away again. A process that is started later has none. */
function holdBack(pids, times) {
  for (const name of fs.existsSync(ROOT) ? fs.readdirSync(ROOT) : []) {
    if (name.startsWith(NAME)) try { fs.rmdirSync(path.join(ROOT, name)); } catch { /* another run has it */ }
  }
  const period = Math.max(PERIOD_US, Math.ceil(SLICE_US * times));
  const made = [];
  const release = () => {
    for (const { dir, pid } of made.splice(0)) {
      try { fs.writeFileSync(path.join(ROOT, 'tasks'), String(pid)); } catch { /* it has ended */ }
      try { fs.rmdirSync(dir); } catch { /* a thread begun meanwhile is in it: the next run takes it away */ }
    }
  };
  try {
    for (const pid of pids) {
      const dir = path.join(ROOT, NAME + pid);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir); // one from before is there while a thread is in it
      made.push({ dir, pid });
      fs.writeFileSync(path.join(dir, 'cpu.cfs_period_us'), String(period));
      fs.writeFileSync(path.join(dir, 'cpu.cfs_quota_us'), String(Math.floor(period / times)));
      fs.writeFileSync(path.join(dir, 'tasks'), String(pid)); // one thread, not cgroup.procs
    }
  } catch (err) { release(); throw new Error(`--slow needs root and the first version of control groups: ${err.message}`); }
  return release;
}

module.exports = { holdBack };
