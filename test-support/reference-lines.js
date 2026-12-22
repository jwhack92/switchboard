'use strict';
// Lines as they stand in answers, transcripts, plans and the output of programs,
// each with the files a click in them has to reach, and the folders they are
// about. test/reference-lines.test.js reads them in a terminal.
//
// A target is `<file under the work folder>[:line[-end]]`. `ask N`: a list of N
// files. `tree N`: a list of N that only another worktree has. `folder:` a folder.
// `beside N`: the same of a folder beside the project. {work} in a line is the work folder, {url} the same in a file: address.

const fs = require('fs');
const path = require('path');

const FILES = {
  harbor: [
    'main.js', 'preload.js', 'package.json', 'README.md', 'CHANGELOG.md', 'Makefile', 'Dockerfile', '.gitignore', '.env.example', 'tsconfig.json',
    'src/app.js', 'src/server.js', 'src/index.js', 'src/a/b.ts', 'src/a/c.tsx', 'src/a/index.js', 'src/utils/format.ts', 'src/utils/parse-date.ts',
    'src/[id]/page.tsx', 'src/(shop)/layout.tsx', 'src/main.rs', 'src/lib.rs', 'src/styles/main.css', 'src/types.d.ts',
    'lib/index.js', 'lib/x.py', 'lib/worker.py', 'lib/__init__.py', 'cmd/harbor/main.go', 'cmd/harbor/serve.go',
    'src/main/java/com/example/Ledger.java', 'src/main/java/com/example/OrderBook.java', 'Services/Printer.cs',
    'docs/plan.md', 'docs/setup.md', 'docs/My Report.md', 'docs/Release notes 2026.md', "docs/it's done.md", 'docs/Übersicht.md', 'docs/café.md',
    'docs/notes (1).md', 'docs/architecture/decision-record-for-the-long-names-of-files.md', 'scripts/build.sh', 'scripts/deploy.ps1',
    'test/app.test.js', 'test/main.test.js', 'test/parse.test.ts', 'public/index.html', 'public/viewer-panel.js', '.github/workflows/build.yml',
  ],
  pier: ['main.go', 'README.md', 'src/dock.js', 'docs/tides.md', 'package.json', 'setup.py'],
  'harbor-wt': ['main.js', 'src/app.js', 'src/only-there.js', 'docs/draft of the tree.md'],
};

/** Makes the folders under `work`. harbor-wt is a worktree of harbor, as git writes it. */
function makeFolders(work) {
  const write = (file, text) => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  };
  const lines = Array.from({ length: 400 }, (_, i) => `line ${i + 1}`).join('\n');
  for (const [repository, files] of Object.entries(FILES)) for (const file of files) write(path.join(work, repository, file), lines);
  for (const repository of ['harbor', 'pier']) write(path.join(work, repository, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  const kept = path.join(work, 'harbor', '.git', 'worktrees', 'harbor-wt');
  write(path.join(kept, 'gitdir'), `${path.join(work, 'harbor-wt', '.git')}\n`);
  write(path.join(work, 'harbor-wt', '.git'), `gitdir: ${kept}\n`);
}

// [kind, text, targets]
const LINES = [
  // ── An answer: a name and its line ──
  ['name', 'The window is made in main.js, before the menu.', ['harbor/main.js']],
  ['name', 'I changed preload.js and package.json.', ['harbor/preload.js', 'harbor/package.json']],
  ['name', '- `main.js`: the new handler', ['harbor/main.js']],
  ['name', '**README.md** says how to start it.', ['harbor/README.md']],
  ['name', 'format.ts has the only copy of it.', ['harbor/src/utils/format.ts']],
  ['name', 'Is it in viewer-panel.js? Yes.', ['harbor/public/viewer-panel.js']],
  ['name', 'main.js\'s first lines', ['harbor/main.js']],
  ['name', 'the main.js/preload.js pair', ['harbor/main.js', 'harbor/preload.js']],
  ['name', 'main.js, preload.js and server.js:5', ['harbor/main.js', 'harbor/preload.js', 'harbor/src/server.js:5']],
  ['name', 'See Makefile and Dockerfile.', ['harbor/Makefile', 'harbor/Dockerfile']],
  ['name', 'Add it to .gitignore, .env.example too', ['harbor/.gitignore', 'harbor/.env.example']],
  ['name', 'tsconfig.json→package.json', ['harbor/tsconfig.json', 'harbor/package.json']],
  ['name', 'types.d.ts and build.yml', ['harbor/src/types.d.ts', 'harbor/.github/workflows/build.yml']],
  ['name', 'app.test.js—the slow one—fails', ['harbor/test/app.test.js']],
  ['line', 'main.js:120', ['harbor/main.js:120']],
  ['line', 'main.js:120-140', ['harbor/main.js:120-140']],
  ['line', 'main.js:120–140 does it', ['harbor/main.js:120-140']],
  ['line', 'The check is at src/app.js:42.', ['harbor/src/app.js:42']],
  ['line', '(src/app.js:42:7)', ['harbor/src/app.js:42']],
  ['line', '`src/app.js:42`, `src/server.js:7-9`', ['harbor/src/app.js:42', 'harbor/src/server.js:7-9']],
  ['line', 'src/a/b.ts#L12', ['harbor/src/a/b.ts:12']],
  ['line', 'src/a/b.ts#L12-L20 and b.ts#L3-5', ['harbor/src/a/b.ts:12-20', 'harbor/src/a/b.ts:3-5']],
  ['line', 'main.js:12,40,77', ['harbor/main.js:12']],
  ['line', 'main.js:12, 40 and 77', ['harbor/main.js:12']],
  ['line', 'main.js:L30', ['harbor/main.js:30']],
  ['line', 'main.js:L30-L35', ['harbor/main.js:30-35']],
  ['line', 'main.js line 12', ['harbor/main.js:12']],
  ['line', 'main.js, line 12, is wrong', ['harbor/main.js:12']],
  ['line', '`main.js` line 12', ['harbor/main.js:12']],
  ['line', '`main.js` (line 12)', ['harbor/main.js:12']],
  ['line', 'main.js (lines 12-20)', ['harbor/main.js:12-20']],
  ['line', 'main.js lines 12 to 20', ['harbor/main.js:12-20']],
  ['line', 'see lines 40 to 60 of x.py', ['harbor/lib/x.py:40-60']],
  ['line', 'line 7 of `src/app.js`', ['harbor/src/app.js:7']],
  ['line', 'Lines 40–60 in lib/x.py', ['harbor/lib/x.py:40-60']],
  ['line', 'at line 9 in src/server.js.', ['harbor/src/server.js:9']],
  ['line', 'main.js(12)', ['harbor/main.js:12']],
  // ── Tool lines and lists of Claude Code ──
  ['tool', '● Update(src/app.js)', ['harbor/src/app.js']],
  ['tool', '● Read(main.js · lines 120-140)', ['harbor/main.js:120-140']],
  ['tool', '● Read(src/a/b.ts)', ['harbor/src/a/b.ts']],
  ['tool', '● Write(docs/My Report.md)', ['harbor/docs/My Report.md']],
  ['tool', '● Search(pattern: "total", path: "src/app.js")', ['harbor/src/app.js']],
  ['tool', '  ⎿  Updated src/app.js with 3 additions and 1 removal', ['harbor/src/app.js']],
  ['tool', '  ⎿  src/app.js:12:  const total = 1;', ['harbor/src/app.js:12']],
  ['tool', 'src/app.js-13-  return total;', []],
  ['tool', '> @src/app.js look at this', ['harbor/src/app.js']],
  ['tool', '> @docs/plan.md#L3-8 is it right?', ['harbor/docs/plan.md:3-8']],
  ['tool', ' M src/app.js', ['harbor/src/app.js']],
  ['tool', '?? docs/plan.md', ['harbor/docs/plan.md']],
  ['tool', '\tmodified:   src/app.js', ['harbor/src/app.js']],
  ['tool', '\trenamed:    src/old.js -> src/app.js', ['harbor/src/app.js']],
  ['tool', ' src/app.js        | 12 +++---', ['harbor/src/app.js']],
  ['tool', ' src/{old => utils}/format.ts | 2 +-', ['harbor/src/utils/format.ts']],
  ['tool', '├── src/app.js', ['harbor/src/app.js']],
  ['tool', '│   └── format.ts', ['harbor/src/utils/format.ts']],
  // ── Paths ──
  ['path', './src/app.js', ['harbor/src/app.js']],
  ['path', '../pier/src/dock.js', ['pier/src/dock.js']],
  ['path', '../pier/src/dock.js:4', ['pier/src/dock.js:4']],
  ['path', '{work}/harbor/main.js', ['harbor/main.js']],
  ['path', '{work}/pier/docs/tides.md:8', ['pier/docs/tides.md:8']],
  ['path', '~/pier/README.md', ['pier/README.md']],
  ['path', '{url}/harbor/main.js', ['harbor/main.js']],
  ['path', '{url}/harbor/main.js#L20', ['harbor/main.js:20']],
  ['path', '{url}/harbor/docs/My%20Report.md', ['harbor/docs/My Report.md']],
  ['path', 'src\\app.js', ['harbor/src/app.js']],
  ['path', '.\\src\\a\\b.ts:12', ['harbor/src/a/b.ts:12']],
  ['path', 'harbor/src/app.js', ['harbor/src/app.js']],
  ['path', 'pier/src/dock.js:3', ['beside 1']],
  ['path', 'utils/format.ts', ['harbor/src/utils/format.ts']],
  ['path', 'src/utils/ has both', ['folder:harbor/src/utils']],
  ['path', 'in src/utils/.', ['folder:harbor/src/utils']],
  ['path', 'src/[id]/page.tsx', ['harbor/src/[id]/page.tsx']],
  ['path', 'src/(shop)/layout.tsx:3', ['harbor/src/(shop)/layout.tsx:3']],
  ['path', '(see src/(shop)/layout.tsx)', ['harbor/src/(shop)/layout.tsx']],
  ['path', 'docs/Übersicht.md', ['harbor/docs/Übersicht.md']],
  ['path', 'Übersicht.md und café.md', ['harbor/docs/Übersicht.md', 'harbor/docs/café.md']],
  ['path', 'docs/cafe\u0301.md', ['harbor/docs/café.md']],
  ['path', '"src/app.js"', ['harbor/src/app.js']],
  ['path', "'src/app.js', 'main.js'", ['harbor/src/app.js', 'harbor/main.js']],
  ['path', '“src/app.js”', ['harbor/src/app.js']],
  ['path', '‘main.js’ and «preload.js»', ['harbor/main.js', 'harbor/preload.js']],
  ['path', 'src/app.js;main.js', ['harbor/src/app.js', 'harbor/main.js']],
  ['path', 'file=src/app.js', ['harbor/src/app.js']],
  ['path', '--config=tsconfig.json', ['harbor/tsconfig.json']],
  ['path', 'Run `node src/server.js --watch` and "cat main.js"', ['harbor/src/server.js', 'harbor/main.js']],
  ['path', 'node ./src/server.js --watch', ['harbor/src/server.js']],
  ['path', '[src/app.js]', ['harbor/src/app.js']],
  ['path', '{src/app.js}', ['harbor/src/app.js']],
  ['path', '<src/app.js>', ['harbor/src/app.js']],
  ['path', 'src/app.js,src/server.js', ['harbor/src/app.js', 'harbor/src/server.js']],
  // ── Paths with spaces ──
  ['space', '"docs/My Report.md"', ['harbor/docs/My Report.md']],
  ['space', '`docs/Release notes 2026.md:4`', ['harbor/docs/Release notes 2026.md:4']],
  ['space', 'I wrote docs/My Report.md for you.', ['harbor/docs/My Report.md']],
  ['space', 'docs/Release notes 2026.md', ['harbor/docs/Release notes 2026.md']],
  ['space', 'docs/notes (1).md', ['harbor/docs/notes (1).md']],
  ['space', "docs/it's done.md", ["harbor/docs/it's done.md"]],
  ['space', '{work}/harbor/docs/My Report.md', ['harbor/docs/My Report.md']],
  ['space', 'docs/My\\ Report.md', ['harbor/docs/My Report.md']],
  ['space', '`My Report.md`', ['harbor/docs/My Report.md']],
  // ── Markdown ──
  ['markdown', '[the plan](docs/plan.md)', ['harbor/docs/plan.md']],
  ['markdown', '[app.js:42](src/app.js#L42)', ['harbor/src/app.js:42']],
  ['markdown', '[report](<docs/My Report.md>)', ['harbor/docs/My Report.md']],
  ['markdown', '[report](docs/My%20Report.md)', ['harbor/docs/My Report.md']],
  ['markdown', '[plan](docs/plan.md "The plan")', ['harbor/docs/plan.md']],
  ['markdown', '![image](public/index.html)', ['harbor/public/index.html']],
  ['markdown', '[[plan]]', ['harbor/docs/plan.md']],
  ['markdown', '[[plan#Steps|the steps]]', ['harbor/docs/plan.md']],
  ['markdown', '[[My Report]]', ['harbor/docs/My Report.md']],
  ['markdown', '[[docs/setup.md]]', ['harbor/docs/setup.md']],
  ['markdown', '| `src/app.js` | main.js:3 |', ['harbor/src/app.js', 'harbor/main.js:3']],
  ['markdown', '|src/app.js|main.js|', ['harbor/src/app.js', 'harbor/main.js']],
  ['markdown', '[Steps](#steps)', []],
  // ── Diffs ──
  ['diff', 'diff --git a/src/app.js b/src/app.js', ['harbor/src/app.js', 'harbor/src/app.js']],
  ['diff', '--- a/src/app.js', ['harbor/src/app.js']],
  ['diff', '+++ b/src/app.js', ['harbor/src/app.js']],
  ['diff', '--- /dev/null', []],
  ['diff', '@@ -12,7 +12,9 @@ function total() {', []],
  ['diff', 'rename to src/utils/format.ts', ['harbor/src/utils/format.ts']],
  // ── Stack traces ──
  ['stack', '    at total (src/app.js:42:7)', ['harbor/src/app.js:42']],
  ['stack', '    at Object.<anonymous> ({work}/harbor/main.js:12:3)', ['harbor/main.js:12']],
  ['stack', '    at async {url}/harbor/src/server.js:7:1', ['harbor/src/server.js:7']],
  ['stack', '    at node:internal/main/run_main_module:36:49', []],
  ['stack', '  File "{work}/harbor/lib/x.py", line 40, in total', ['harbor/lib/x.py:40']],
  ['stack', '  File "lib/worker.py", line 7, in <module>', ['harbor/lib/worker.py:7']],
  ['stack', '  File "<frozen runpy>", line 198, in _run_module_as_main', []],
  ['stack', '\tat com.example.Ledger.total(Ledger.java:31)', ['harbor/src/main/java/com/example/Ledger.java:31']],
  ['stack', '\tat java.base/java.lang.Thread.run(Thread.java:840)', []],
  ['stack', '\t{work}/harbor/cmd/harbor/serve.go:52 +0x1d', ['harbor/cmd/harbor/serve.go:52']],
  ['stack', '             at ./src/main.rs:9:5', ['harbor/src/main.rs:9']],
  ['stack', "thread 'main' panicked at src/lib.rs:14:9:", ['harbor/src/lib.rs:14']],
  ['stack', '   at Harbor.Printer.Print() in {work}/harbor/Services/Printer.cs:line 18', ['harbor/Services/Printer.cs:18']],
  // ── Compilers and checkers ──
  ['compiler', "src/a/b.ts(12,5): error TS2322: Type 'string' is not", ['harbor/src/a/b.ts:12']],
  ['compiler', 'src/a/b.ts:12:5 - error TS2322: Type', ['harbor/src/a/b.ts:12']],
  ['compiler', 'src/main/java/com/example/OrderBook.java:14: error: cannot find symbol', ['harbor/src/main/java/com/example/OrderBook.java:14']],
  ['compiler', '[ERROR] {work}/harbor/src/main/java/com/example/OrderBook.java:[14,9] cannot find symbol', ['harbor/src/main/java/com/example/OrderBook.java:14']],
  ['compiler', '  --> src/main.rs:9:5', ['harbor/src/main.rs:9']],
  ['compiler', 'cmd/harbor/serve.go:52:2: undefined: listen', ['harbor/cmd/harbor/serve.go:52']],
  ['compiler', 'lib/x.py:40: error: Incompatible types  [assignment]', ['harbor/lib/x.py:40']],
  ['compiler', 'Services/Printer.cs(18,9): warning CS0168', ['harbor/Services/Printer.cs:18']],
  ['compiler', 'FAILED test/parse.test.ts::adds - AssertionError', ['harbor/test/parse.test.ts']],
  ['compiler', ' ✓ test/app.test.js (12 tests) 40ms', ['harbor/test/app.test.js']],
  ['compiler', './scripts/build.sh: line 12: npm: command not found', ['harbor/scripts/build.sh:12']],
  // ── More than one, elsewhere, gone ──
  ['several', 'index.js has the exports', ['ask 3']],
  ['several', '`index.js:5`', ['ask 3']],
  ['several', 'src/index.js is the one', ['harbor/src/index.js']],
  ['elsewhere', 'only-there.js is new', ['tree 1']],
  ['elsewhere', 'src/only-there.js:3', ['tree 1']],
  ['gone', 'I removed src/old.js and old-name.ts.', []],
  ['gone', 'lib/gone/', []],
  // ── No reference ──
  ['none', 'Fixed in 4c5a6da4, see #123 and owner/repo#45.', []],
  ['none', 'It calls openPanel() and app.on(\'ready\').', []],
  ['none', 'and/or, yes/no, 24/7, client/server, 1/2', []],
  ['none', 'Node.js 22.12, e.g. v1.2.3, i.e. the last', []],
  ['none', 'https://example.com/src/app.js and me@example.com', []],
  ['none', 'process.env.HOME, this.main.js_thing, a.b.c', []],
  ['none', 'npm test && git push', []],
  ['none', 'It took 12:40, or 3.5 s; 100% done.', []],
];

module.exports = { FILES, LINES, makeFolders };
