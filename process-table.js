'use strict';
// process-table.js: reading a process list, and what one session uses in it.
//
// Pure: no process is started here (process-sampler.js does that) and nothing
// is looked up. A sample is { atMs, slackMs, rows }: when it was taken, how far
// its start times can be off, and one row per process:
//   { pid, ppid, startMs | null, memoryBytes, cpuMs | null, name }
// memoryBytes is what the process has in memory now (Windows: working set,
// elsewhere: resident size). Memory that several processes share is counted in
// each of them, so a sum over a tree is on the high side.

/** A whole number written with digits only, or null. No locale ever writes one differently. */
const whole = (text) => (/^\d+$/.test(text || '') ? Number(text) : null);

/** Windows counts time in units of 100 ns. */
const TICKS_PER_MS = 10000;
/** And from 1601 on; a sample counts from 1970, as Date.now() does. */
const MS_1601_TO_1970 = 11644473600000;
const timeOf = (text) => (whole(text) === null ? null : whole(text) / TICKS_PER_MS - MS_1601_TO_1970);

/**
 * One answer of the Windows helper: a "T" line with the time, then a line per
 * process with pid, parent pid, start, working set, kernel time, user time and
 * name; or an "E" line with the reason it has no list.
 */
function parseWindowsSample(text) {
  let atMs = null;
  const rows = [];
  for (const line of String(text).split(/\r?\n/)) {
    const [first, second, start, memory, kernel, user, ...name] = line.split('\t');
    if (first === 'E') throw new Error(second || 'the process list could not be read');
    if (first === 'T') { atMs = timeOf(second); continue; }
    if (whole(first) === null || whole(second) === null || !name.length) continue;
    rows.push({
      pid: whole(first),
      ppid: whole(second),
      startMs: timeOf(start),
      memoryBytes: whole(memory) || 0,
      cpuMs: whole(kernel) === null || whole(user) === null ? null : (whole(kernel) + whole(user)) / TICKS_PER_MS,
      name: name.join(' ').trim(),
    });
  }
  if (atMs === null) throw new Error('the process list has no time');
  if (!rows.length) throw new Error('the process list is empty');
  return { atMs, slackMs: 0, rows };
}

/** "[[days-]hours:]minutes:seconds[.fraction]", as ps writes ages and CPU times, in ms. */
function psTimeMs(text) {
  const m = /^(?:(\d+)-)?(?:(\d+):)?(\d+):(\d+)(?:[.,](\d+))?$/.exec(text);
  if (!m) return null;
  const [days, hours, minutes, seconds] = m.slice(1, 5).map((n) => Number(n || 0));
  return (((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000 + Math.round(Number(`0.${m[5] || 0}`) * 1000);
}

/** ps gives ages in whole seconds and reads the processes one after the other. */
const PS_SLACK_MS = 2000;

/** What `ps -A -o pid=,ppid=,etime=,rss=,stat=,time=,comm=` printed at atMs. rss is in KiB. */
function parsePsSample(text, atMs) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
    if (!m || m[5].startsWith('Z')) continue;
    const age = psTimeMs(m[3]);
    rows.push({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      startMs: age === null ? null : atMs - age,
      memoryBytes: Number(m[4]) * 1024,
      cpuMs: psTimeMs(m[6]),
      name: m[7].split('/').pop() || m[7],
    });
  }
  if (!rows.length) throw new Error('the process list is empty');
  return { atMs, slackMs: PS_SLACK_MS, rows };
}

/** /proc counts CPU time in ticks of 1/100 s (USER_HZ, whatever the kernel's own clock). */
const LINUX_TICK_MS = 10;

/**
 * CPU time from the text of /proc/<pid>/stat, or null: utime and stime, the
 * fields 14 and 15. Field 2 is the name in brackets and may hold spaces and
 * brackets itself, so the count starts after the last one.
 */
function linuxCpuMs(text) {
  const fields = text.slice(text.lastIndexOf(')') + 1).trim().split(/\s+/); // from field 3 on
  const user = whole(fields[11]);
  const system = whole(fields[12]);
  return user === null || system === null ? null : (user + system) * LINUX_TICK_MS;
}

/**
 * The process rootPid and everything under it, parents before children and the
 * heaviest first among siblings, each with its depth. Empty when the root is
 * not in the list.
 *
 * A parent pid alone proves nothing on Windows: it stays when the parent ends,
 * and the pid is given out again. So a child counts only when it started at or
 * after its parent, and a process whose start time cannot be read is nobody's
 * child. The root's pid is current: node-pty holds that process until it exits.
 */
function processTree(sample, rootPid) {
  const root = sample.rows.find((r) => r.pid === rootPid);
  if (!rootPid || !root) return [];
  const byParent = new Map();
  for (const r of sample.rows) {
    if (!byParent.has(r.ppid)) byParent.set(r.ppid, []);
    byParent.get(r.ppid).push(r);
  }
  const out = [];
  const seen = new Set();
  const visit = (proc, depth) => {
    if (seen.has(proc.pid)) return; // a cycle
    seen.add(proc.pid);
    out.push({ ...proc, depth });
    if (proc.startMs === null) return;
    (byParent.get(proc.pid) || [])
      .filter((kid) => kid.startMs !== null && kid.startMs >= proc.startMs - sample.slackMs)
      .sort((a, b) => b.memoryBytes - a.memoryBytes || a.pid - b.pid)
      .forEach((kid) => visit(kid, depth + 1));
  };
  visit(root, 0);
  return out;
}

/**
 * pid → CPU percent between two samples, as a share of the whole computer:
 * 100 is every core busy, the way the Windows Task Manager counts. Only for a
 * process that is in both (same pid, same start time).
 */
function cpuPercents(before, now, cores) {
  const out = new Map();
  const elapsed = before ? now.atMs - before.atMs : 0;
  if (elapsed <= 0) return out;
  const old = new Map(before.rows.map((r) => [r.pid, r]));
  for (const r of now.rows) {
    const was = old.get(r.pid);
    if (!was || r.startMs === null || was.startMs === null || r.cpuMs === null || was.cpuMs === null) continue;
    if (Math.abs(r.startMs - was.startMs) > now.slackMs) continue;
    out.set(r.pid, Math.min(100, Math.max(0, (r.cpuMs - was.cpuMs) / elapsed / cores * 100)));
  }
  return out;
}

/**
 * What each session uses, the heaviest first. A session is { pid, ...rest };
 * the rest is handed on. memoryBytes and cpu are null where there is nothing
 * to say: no sample yet, or the session's process is not in it.
 */
function measureSessions(sessions, before, now, cores) {
  const cpu = now ? cpuPercents(before, now, cores) : new Map();
  return sessions.map(({ pid, ...rest }) => {
    const processes = (now ? processTree(now, pid) : []).map((p) => ({
      pid: p.pid, name: p.name, depth: p.depth, memoryBytes: p.memoryBytes, cpu: cpu.has(p.pid) ? cpu.get(p.pid) : null,
    }));
    const known = processes.filter((p) => p.cpu !== null);
    return {
      ...rest,
      memoryBytes: processes.length ? processes.reduce((sum, p) => sum + p.memoryBytes, 0) : null,
      cpu: known.length ? Math.min(100, known.reduce((sum, p) => sum + p.cpu, 0)) : null,
      processCount: processes.length,
      processes,
    };
  }).sort((a, b) => (b.memoryBytes ?? -1) - (a.memoryBytes ?? -1));
}

module.exports = { parseWindowsSample, parsePsSample, linuxCpuMs, processTree, cpuPercents, measureSessions };
