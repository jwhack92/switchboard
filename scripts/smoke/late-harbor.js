'use strict';

// What late-comers.js and late-walk.js look at: a folder with Git, a remote, changes and a
// worktree, sessions with pull requests, notes, plans, and a service that says the limits.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { encodeProjectPath } = require('../../encode-project-path');
const { makeTranscript } = require('./transcripts');

const TITLES = ['Paint the gate', 'Mend the wall', 'Count the red boats of the whole harbor and write them down', 'Lay the buoy', 'Light the lamp'];
const SESSIONS = Array.from({ length: 20 }, (_, i) => ({ id: `ce${String(i).padStart(2, '0')}1111-1111-4111-8111-111111111111`, title: TITLES[i] || `Paint boat ${i + 1}` }));

/** count: how many sessions there are. */
function fill(run, count = 20) {
  const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd, env: run.env, stdio: 'pipe' });
  for (const dir of [run.harbor, run.pier]) {
    for (const name of ['gate.js', 'lamp.js', 'README.md']) fs.writeFileSync(path.join(dir, name), `// ${name}\nconst red = 1;\n`);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, 'add', '.');
    git(dir, 'commit', '-q', '-m', 'Open the harbor');
    git(dir, 'remote', 'add', 'origin', 'https://github.com/acme/harbor.git');
    git(dir, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(dir, 'config', 'branch.main.remote', 'origin');
    git(dir, 'config', 'branch.main.merge', 'refs/heads/main');
    fs.writeFileSync(path.join(dir, 'gate.js'), '// gate.js\nconst green = 1;\n');
    git(dir, 'commit', '-qam', 'Paint the gate green');
    git(dir, 'worktree', 'add', '-q', '-b', 'lamp', path.join(path.dirname(dir), `${path.basename(dir)}-lamp`));
    fs.writeFileSync(path.join(dir, 'gate.js'), '// gate.js\nconst blue = 1;\n');
    fs.writeFileSync(path.join(dir, 'crew.txt'), 'invented\n');
  }
  const claude = path.join(run.home, '.claude');
  for (const [i, { id, title }] of SESSIONS.slice(0, count).entries()) {
    const cwd = i % 4 === 3 ? run.pier : run.harbor;
    const dir = path.join(claude, 'projects', encodeProjectPath(cwd));
    fs.mkdirSync(path.join(dir, 'memory'), { recursive: true });
    const more = i % 3 ? '' : JSON.stringify({ type: 'pr-link', sessionId: id, prNumber: 41 + i, prUrl: `https://github.com/acme/harbor/pull/${41 + i}`, prRepository: 'acme/harbor', timestamp: new Date().toISOString() }) + '\n';
    fs.writeFileSync(path.join(dir, `${id}.jsonl`), makeTranscript({ sessionId: id, cwd, title, startMs: Date.now() - (i + 1) * 1800000 }).replace(/"role":"assistant",/g, '"role":"assistant","model":"claude-opus-5-5",') + more);
    fs.writeFileSync(path.join(dir, 'memory', 'tide.md'), '# Tide\n\nSee [[pier]].\n');
    fs.writeFileSync(path.join(dir, 'memory', 'pier.md'), '# Pier\n');
  }
  for (const dir of ['plans', 'sessions']) fs.mkdirSync(path.join(claude, dir), { recursive: true });
  fs.writeFileSync(path.join(claude, 'plans', 'dock.md'), '# Plan of the dock\n\nMend it.\n');
  fs.writeFileSync(path.join(claude, 'CLAUDE.md'), '# Notes\n\nInvented.\n');
}

/** The limits of the plan come from a function in the main process: nothing goes over the network. */
const serve = (main) => main.eval(`(() => {
  const source = process.mainModule.require('./usage-source'), hours = (n) => new Date(Date.now() + n * 3600000).toISOString();
  const body = { five_hour: { utilization: 82, resets_at: hours(3) }, seven_day: { utilization: 41, resets_at: hours(96) }, limits: [], extra_usage: { is_enabled: false } };
  source.init({ log: console, now: () => Date.now(), getCredentials: () => ({ accessToken: 'invented' }), fetchImpl: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => body }) });
  source.reset();
})()`);

module.exports = { fill, serve, SESSIONS };
