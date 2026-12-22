'use strict';
// A made-up year of work for the search: 400 sessions with their conversations, 46 agent files, the
// files of a repository, and 60 questions somebody would type, each with what should come first.
// The same every time. test/search-questions.test.js asks them, scripts/bench/search-questions.js counts.

const DAY = 86400000;
/** When the year ends. Local noon, or a date would be another day elsewhere. */
const NOW = new Date(2026, 11, 20, 12).getTime();
const at = (month, day, year = 2026) => new Date(year, month - 1, day, 11).getTime();

// key: [when, folder, title, what the user wrote, what Claude wrote]
const TOLD = {
  login: [at(3, 9), 'webshop', 'Fix login timeout', ['Users are thrown out after five minutes, can you look at the sign-in?', 'yes, raise it to an hour'], ['The session cookie expires too early. I raised maxAge.']],
  reset: [at(5, 4), 'gateway', 'Uploads break on slow lines', ['Uploads die with ECONNRESET when the line is slow'], ['The proxy closes idle sockets. I raised keepAliveTimeout.']],
  mainline: [at(6, 2), 'switchdesk', 'Window does not come back', ['It crashes at main.js:120 after the second start'], ['The window was null there. I check for it now.']],
  branch: [at(7, 14), 'webshop', 'Coupons in the cart', ['Go on with the branch feature/coupon-stacking please'], ['Two coupons can now be used together.']],
  kube: [at(2, 11), 'infra', 'Move the cluster to Kubernetes 1.32', ['Plan the upgrade of the cluster'], ['Drained the nodes one by one.']],
  invoice: [at(4, 21), 'billing', 'Invoice numbers without gaps', ['The tax office wants numbers without gaps'], ['A sequence can leave gaps, so I use a locked row.']],
  resume: [at(1, 28), 'website', 'Résumé page for the website', ['Make a page for my résumé'], ['The page is there, with a print style.']],
  cafe: [at(8, 6), 'website', 'Menu of the café', ['The menu of the café needs prices'], ['Prices are set in a table.']],
  date: [at(3, 14), 'billing', 'Rounding of cents', ['Pi day bug: the sums are off by one cent'], ['Amounts are kept in cents now.']],
  october: [at(10, 7), 'infra', 'Disk full on the backup host', ['The backup host has no room left'], ['Old snapshots are pruned after 30 days.']],
  path: [at(9, 3), 'gateway', 'Retry of failed requests', ['Look at src/net/retry-policy.ts, it retries a POST'], ['Only idempotent methods are retried now.']],
  port: [at(5, 19), 'gateway', 'Second port for metrics', ['Metrics should listen on 9464'], ['The exporter has its own port.']],
  quote: [at(6, 23), 'webshop', 'Search is slow', ['why does the product list load twice on the first visit'], ['An effect ran twice. It runs once now.']],
  arrow: [at(7, 2), 'switchdesk', 'Null in the parser', ['This throws: const x = a?.b ?? c[0];'], ['c is undefined there.']],
  chinese: [at(4, 2), 'website', '修复中文搜索', ['搜索中文时没有结果'], ['分词器不支持中文，已经改用三元组。']],
  japanese: [at(4, 9), 'website', 'Fonts for Japanese', ['日本語のフォントが小さい'], ['The font size is larger for ja.']],
  dark: [at(11, 12), 'switchdesk', 'Dark mode for the settings', ['The settings page is too bright at night'], ['It follows the system now.']],
  websocket: [at(8, 25), 'gateway', 'WebSocket reconnect storm', ['All clients reconnect at the same moment'], ['A random delay spreads them.']],
  csv: [at(2, 24), 'billing', 'Export to CSV with semicolons', ['Excel here wants semicolons'], ['The separator follows the locale.']],
  auth: [at(9, 17), 'gateway', 'OAuth refresh tokens are rotated', ['Rotate the refresh token on each use'], ['Each token works once.']],
  flaky: [at(10, 21), 'webshop', 'Flaky checkout test', ['The checkout test fails one time in ten'], ['It waited for a fixed time. It waits for the row now.']],
  migration: [at(6, 11), 'billing', 'Database migration for tenants', ['Each tenant needs its own schema'], ['The migration runs per schema.']],
  memory: [at(11, 3), 'switchdesk', 'Memory leak in the terminal', ['After a day it holds 3 GB'], ['Listeners were never removed.']],
  gdpr: [at(5, 27), 'webshop', 'Delete accounts for good', ['GDPR: accounts have to be erased within 30 days'], ['A job erases them each night.']],
  emoji: [at(7, 28), 'webshop', 'Emoji break the order mails', ['A customer named 🦊 gets an empty mail'], ['The column was utf8mb3.']],
  regex: [at(8, 13), 'billing', 'VAT numbers are checked', ['Is ^DE[0-9]{9}$ enough for German numbers?'], ['Yes, with the check digit.']],
  docker: [at(1, 15), 'infra', 'Smaller Docker images', ['The image has 1.8 GB'], ['A second stage brings it to 180 MB.']],
  cron: [at(12, 1), 'infra', 'Nightly job runs twice', ['The nightly job ran twice when the clocks changed'], ['It is scheduled in UTC now.']],
  accessibility: [at(10, 29), 'website', 'Keyboard focus is visible', ['One cannot see where the focus is'], ['There is a ring now.']],
  parser: [at(3, 24), 'switchdesk', 'Rewrite the markdown parser', ['Tables inside of lists come out wrong'], ['The block parser keeps a stack.']],
  error: [at(9, 9), 'infra', 'Certificates run out', ['x509: certificate has expired or is not yet valid'], ['Renewal runs a month ahead.']],
  hash: [at(4, 15), 'gateway', 'Roll back the cache', ['Revert 9f3ac21b, it breaks the cache'], ['Reverted, and a test covers it.']],
  version: [at(11, 20), 'switchdesk', 'Update to Electron 41.2.0', ['Bring the app to the new major version'], ['Two flags were gone.']],
  mail: [at(2, 3), 'billing', 'Reminders for unpaid bills', ['Send a reminder after 14 days'], ['A reminder goes out once.']],
  rate: [at(12, 8), 'gateway', 'Rate limit per customer', ['One customer takes all of the capacity'], ['A bucket for each key.']],
  sidebar: [at(12, 15), 'switchdesk', 'Sidebar jumps while typing', ['The list jumps under my pointer'], ['It is held while the pointer is over it.']],
  env: [at(6, 30), 'infra', 'Secrets out of the repository', ['AWS_SECRET_ACCESS_KEY was in a commit'], ['History is rewritten, the key is revoked.']],
  hyphen: [at(7, 21), 'website', 'Hyphens in long words', ['Long words run out of the box on a phone'], ['hyphens: auto, with the language set.']],
  spanish: [at(8, 19), 'webshop', 'Traducción al español', ['Faltan los textos del año pasado'], ['Los textos están completos.']],
  windows: [at(10, 14), 'switchdesk', 'Paths on Windows', ['C:\\Users\\dev\\app is shown twice in the list'], ['Drive letters are compared without case.']],
};

const FOLDERS = { webshop: '/home/dev/work/webshop', gateway: '/home/dev/work/gateway', switchdesk: '/home/dev/work/switchdesk', infra: '/home/dev/work/infra', billing: '/home/dev/work/billing', website: '/home/dev/sites/website',
  zephyr: '/home/dev/labs/zephyr-dashboard' };

// The rest of the year. Claude's long answers name what the questions ask for, later than the session that is about it.
const SUBJECTS = ['the header', 'price labels', 'the audit log', 'image sizes', 'the help page', 'the queue', 'stock levels', 'the release notes', 'type checks', 'the build', 'form errors', 'the changelog', 'log levels', 'the footer', 'unit tests', 'the address book', 'old flags', 'page titles', 'the readme', 'lint rules'];
const DEEDS = ['Tidy up', 'Look into', 'Speed up', 'Rename', 'Test', 'Explain', 'Split', 'Review', 'Document', 'Simplify'];
const ASIDES = [
  'While I was there I saw that the login has a timeout too, but we did not touch where that is set.',
  'The connection is closed by the peer sometimes, which the log shows as a reset.',
  'I also read the checkout code and a test for it. Nothing flaky there.',
  'A migration of the database is not needed for this. The memory use stays the same, no leak.',
  'The settings have a mode for this, dark or light does not matter.',
  'This is version 40 of the plan. The limit is a rate of 20 for a customer.',
  'Tokens are refreshed elsewhere; the parser and its markdown tables are not part of it.',
  'The invoice view uses the same numbers. The export writes CSV.',
  'I looked at the catalog and the dialog, and at how the sidebar is typed.',
  'The cluster and the docker images are built by another job at night.',
  'Terminal output is long, so I cut it. The window comes back by itself.',
  'Coupons and the cart are not changed. Reminders are sent by mail as before.',
];

function makeYear() {
  const sessions = [];
  const add = (key, when, folder, title, user, claude) => {
    const id = `${String(sessions.length + 1).padStart(8, '0')}-5ea2-4000-8000-000000000000`;
    const says = [];
    for (let i = 0; i < Math.max(user.length, claude.length); i++) {
      if (user[i]) says.push(['user', user[i]]);
      if (claude[i]) says.push(['assistant', claude[i]]);
    }
    sessions.push({ key, id, folder, projectPath: FOLDERS[folder], name: title, summary: user[0].slice(0, 120), created: when, modified: when + 2 * 3600000, says });
  };
  for (const [key, [when, folder, title, user, claude]] of Object.entries(TOLD)) add(key, when, folder, title, user, claude);
  const folders = Object.keys(FOLDERS).filter((name) => name !== 'zephyr');
  add('zephyr', at(5, 12), 'zephyr', 'First sketch', ['Draw three charts side by side'], ['They share one scale.']);
  for (let i = 0; sessions.length < 400; i++) {
    const subject = SUBJECTS[i % SUBJECTS.length], deed = DEEDS[(i * 7 + Math.floor(i / 20)) % DEEDS.length];
    // Nobody works on the days the questions name.
    let when = NOW - DAY - Math.floor((i * 353) / 360) * DAY;
    if ([at(3, 14), at(10, 7)].some((day) => Math.abs(day - when) < 1.5 * DAY)) when -= 4 * DAY;
    const claude = Array.from({ length: 6 }, (_, n) => `Step ${n + 1} of ${subject} is done. ${ASIDES[(i * 5 + n * 7) % ASIDES.length]} ${ASIDES[(i + n * 5) % ASIDES.length]}`);
    add('other' + i, when, folders[i % folders.length], `${deed} ${subject}`, [`${deed} ${subject} in this folder`, 'go on', 'and the tests?', 'fine, commit it', 'what is left?', 'thanks'], claude);
  }
  return sessions;
}

const MEMORY = {
  'webshop/CLAUDE.md': ['webshop CLAUDE.md', '# Webshop\nRun the tests with pnpm test. Prices are in cents.'],
  'gateway/CLAUDE.md': ['gateway CLAUDE.md', '# Gateway\nNever retry a POST. See src/net/retry-policy.ts. Tokens are rotated.'],
  'infra/deploy.md': ['infra deploy.md', '# How to deploy\nDrain a node, then roll the cluster.'],
  'billing/invoices.md': ['billing invoices.md', '# Invoices\nNumbers have no gaps. VAT is checked with ^DE[0-9]{9}$.'],
  'website/style.md': ['website style.md', '# Style\nWrite café and résumé with their accents.'],
  'skills/release/SKILL.md': ['Global release SKILL.md', '# Release\nBump the version, tag it, write the changelog.'],
  ...Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`notes/${i}.md`, [`notes note-${i}.md`, `# Note ${i}\nWhen you deploy or release, ask first. The gateway, the webshop and the invoices each have a file. ${SUBJECTS[i % 20]}: retry later, style as before.`]])),
};

const FILES = ['main.js', 'src/main.ts', 'src/net/retry-policy.ts', 'src/net/retry.ts', 'src/net/policy.ts', 'src/auth/login-timeout.ts', 'src/auth/login.ts', 'src/auth/session-cookie.ts', 'src/ui/sidebar.css', 'src/ui/sidebar.js', 'src/ui/sidebar-model.js',
  'src/ui/café-menu.tsx', 'docs/中文指南.md', 'docs/deploy.md', 'test/login-timeout.test.ts', 'test/checkout.test.ts', 'package.json', 'db/migrations/0042_tenants.sql', 'src/billing/invoice-number.ts', 'src/billing/csv-export.ts',
  ...Array.from({ length: 280 }, (_, i) => `src/parts/${SUBJECTS[i % 20].replace(/^the /, '').replace(/ /g, '-')}/${DEEDS[i % 10].toLowerCase().replace(/ /g, '-')}-${i}.ts`)];

// What is typed, and what should come first: of the sessions, of the agent files, of the files of webshop.
// A way without an answer of its own is not counted for that question.
const QUESTIONS = [
  { q: 'that session where we fixed the login timeout', session: 'login' },
  { q: 'login timeout', session: 'login', file: 'src/auth/login-timeout.ts' },
  { q: 'timeout login', session: 'login', file: 'src/auth/login-timeout.ts' },
  { q: 'login timeuot', session: 'login', file: 'src/auth/login-timeout.ts' },
  { q: 'fixed login', session: 'login' },
  { q: 'ECONNRESET', session: 'reset' },
  { q: 'econreset', session: 'reset' },
  { q: 'main.js:120', session: 'mainline', file: 'main.js' },
  { q: 'feature/coupon-stacking', session: 'branch' },
  { q: 'coupon-stack', session: 'branch' },
  { q: 'kuber', session: 'kube' },
  { q: 'kubernets upgrade', session: 'kube' },
  { q: 'the invoice numbers', session: 'invoice', memory: 'billing/invoices.md', file: 'src/billing/invoice-number.ts' },
  { q: 'invoice gaps', session: 'invoice', memory: 'billing/invoices.md' },
  { q: 'resume page', session: 'resume' },
  { q: 'cafe menu', session: 'cafe', file: 'src/ui/café-menu.tsx' },
  { q: 'café', session: 'cafe', memory: 'website/style.md', file: 'src/ui/café-menu.tsx' },
  { q: '2026-03-14', session: 'date' },
  { q: '7 October', session: 'october' },
  { q: 'october 7 backup', session: 'october' },
  { q: 'src/net/retry-policy.ts', session: 'path', memory: 'gateway/CLAUDE.md', file: 'src/net/retry-policy.ts' },
  { q: 'retry-policy', session: 'path', memory: 'gateway/CLAUDE.md', file: 'src/net/retry-policy.ts' },
  { q: '9464', session: 'port' },
  { q: '"product list load twice"', session: 'quote' },
  { q: 'why does the product list load twice on the first visit', session: 'quote' },
  { q: 'a?.b ?? c[0]', session: 'arrow' },
  { q: '中文', session: 'chinese', file: 'docs/中文指南.md' },
  { q: '搜索中文', session: 'chinese' },
  { q: 'フォント', session: 'japanese' },
  { q: 'dark mode', session: 'dark' },
  { q: 'reconnect storm', session: 'websocket' },
  { q: 'csv export', session: 'csv', file: 'src/billing/csv-export.ts' },
  { q: 'export semicolons', session: 'csv' },
  { q: 'refresh token rotate', session: 'auth' },
  { q: 'where did we rotate the refresh tokens?', session: 'auth' },
  { q: 'flaky test', session: 'flaky' },
  { q: 'checkout test', session: 'flaky', file: 'test/checkout.test.ts' },
  { q: 'databse migration', session: 'migration' },
  { q: 'memory leak', session: 'memory' },
  { q: 'GDPR', session: 'gdpr' },
  { q: '🦊', session: 'emoji' },
  { q: '^DE[0-9]{9}$', session: 'regex', memory: 'billing/invoices.md' },
  { q: 'docker image size', session: 'docker' },
  { q: 'nightly job twice', session: 'cron' },
  { q: 'focus visible keyboard', session: 'accessibility' },
  { q: 'markdown parser', session: 'parser' },
  { q: 'x509: certificate has expired', session: 'error' },
  { q: '9f3ac21b', session: 'hash' },
  { q: 'electron 41', session: 'version' },
  { q: 'reminders unpaid', session: 'mail' },
  { q: 'rate limit customer', session: 'rate' },
  { q: 'sidebar', session: 'sidebar', file: 'src/ui/sidebar.js' },
  { q: 'AWS_SECRET_ACCESS_KEY', session: 'env' },
  { q: 'traduccion espanol', session: 'spanish' },
  { q: 'C:\\Users\\dev\\app', session: 'windows' },
  { q: 'zephyr', session: 'zephyr' },
  { q: 'webshop checkout', session: 'flaky' },
  { q: 'x', session: 'arrow' },
  { q: 'deploy', memory: 'infra/deploy.md', file: 'docs/deploy.md' },
  { q: 'relase version', memory: 'skills/release/SKILL.md' },
];

module.exports = { NOW, makeYear, MEMORY, FILES, QUESTIONS };
