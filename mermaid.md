# Mermaid Diagrams in Previews Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn ` ```mermaid ` blocks into diagrams in two places: the Markdown file preview and Claude's replies in the transcript viewer.

**Architecture:** The text sanitiser does not change. It already lets a mermaid fence through as `<pre><code class="language-mermaid">`: `public/markdown-sanitize.js:151-154` accepts `class` values matching `^language-[\w#+.-]*$`, and raw HTML is masked before parsing (`:377`). After each preview is filled, a render pass finds those blocks. It loads one lazy bundle (mermaid plus DOMPurify) through a script tag the first time a diagram appears, and draws each diagram with locked strict settings. Each SVG is cleaned with DOMPurify and a post-filter, then replaces its block. Failures show the source with a note.

**Tech Stack:** mermaid 12.1.0 and dompurify 3.4.17 (the versions another fork ships; `ea149add` package.json and lockfile), esbuild IIFE bundle, plain renderer JS, `node --test` with fake DOMs.

**Spec:** the Design section below. another fork `ea149add` (`public/viewer-toolbar.js:108-142`, `:173-229`, `:261`, `:322-332`) was read for its safety settings. It is not copied: it replaces the sanitiser with DOMPurify, and this app keeps its own.

## Design (decided by the owner)

- Where: **"File preview + transcripts (Recommended)"**.
- Cleaning: **"Add DOMPurify for SVG (Recommended)"**. It is declared in package.json and used only on diagram SVG. `markdown-sanitize.js` stays as it is.
- Loading: **"On first diagram, in the page (Recommended)"**. A script tag is added on first use; there is no hidden frame.
- Decided here, not asked (say if wrong):
  - Diagrams use mermaid's `'dark'` theme. The app has no light theme; the only theme switch is for the terminal (`public/app.js:140`).
  - The sidebar hover preview (`public/projects-view.js:181`) keeps showing the source; it is a small popup.
  - No DOM test library is added (the repo has none). Cleaning is tested with a fake DOMPurify that records its options and a fake node tree for the post-filter. Real-DOMPurify behaviour is covered by the manual check.

## Global Constraints

- Build on a branch of its own with its own `npm ci`.
- Exact versions: `"mermaid": "12.1.0"` and `"dompurify": "3.4.17"`, both saved exact. Before installing, check that each was published at least two weeks ago. In PowerShell: `(npm view mermaid time --json | ConvertFrom-Json).'12.1.0'` and `(npm view dompurify time --json | ConvertFrom-Json).'3.4.17'`.
- Bundle: `public/diagram-setup.js` builds to `public/diagram-bundle.js` with `esbuild … --bundle --format=iife --platform=browser --minify`, like `bundle:codemirror` (package.json). Add `public/diagram-bundle.js` to `.gitignore`.
- The bundle publishes `window.SwitchboardDiagrams = { mermaid, DOMPurify }` and nothing else.
- The CSP (`public/index.html:60`) stays as it is. `script-src 'self' file:` allows a relative script tag, and `style-src 'unsafe-inline'` covers mermaid's inline styles.
- The mermaid config is locked. Use another fork's values: `startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, htmlLabels: false, flowchart: { htmlLabels: false }, theme: 'dark'`, and `secure` listing every key of mermaid's defaults plus `'secure', 'htmlLabels', 'themeCSS'`. This stops a `%%{init}%%` directive from loosening it.
- DOMPurify SVG options: `USE_PROFILES: { svg: true, svgFilters: true }`, `FORBID_TAGS: ['foreignObject','image','feImage','animate','animateMotion','animateTransform','set']` and `RETURN_DOM_FRAGMENT: true`. After that, keep only `href`/`xlink:href` values that start with `#`, remove `src` and `xml:base`, and drop any `<style>` text or `style` attribute that contains `\`, `<`, `url(` (other than `url(#…)`), `expression(`, `//`, `@import` or a scheme (`[a-z]+:`).
- Never put SVG through `innerHTML`. Insert the cleaned fragment with `replaceWith` or `appendChild`.
- Commits stage explicit paths, and `git rev-parse --abbrev-ref HEAD` is checked before each one.
- Renderer-only change: a window reload picks it up, with no app restart (memory: switchboard-reload-semantics). The `npm start` script gains a bundle step.

## Review Focus

1. **A hostile diagram** (`%%{init: {"securityLevel":"loose"}}%%`, `click A call alert()`, an `href` to `javascript:`, an `<img onerror>` label, `@import` or `url(http…)` in a style) must render inertly or be refused. No script runs and nothing is fetched. [Task 1]
2. **One broken diagram among good ones**: only that block shows its source with "Unable to render Mermaid diagram."; the rest draw. [Task 2]
3. **A file that changes while its diagrams are rendering** (the file-watcher path, `viewer-panel.js:533`): output from the older render never lands in the newer preview. [Task 2]
4. **A missing or broken bundle** (the bundle step was not run): blocks stay as code with one note, and the next preview retries the load. [Task 2]
5. **A transcript with many diagrams**: they render one at a time, so the window stays responsive, and nothing loads at all when a preview has no mermaid block. [Task 2]

## File Structure

- Create `public/markdown-diagrams.js`, a UMD module like `public/markdown-sanitize.js:415-417`. It holds the config, the source check, the SVG clean-up, the loader and the render pass.
- Create `public/diagram-setup.js` (the bundle entry).
- Modify:
  - `package.json`: dependencies and scripts.
  - `.gitignore`
  - `public/index.html`: a `<script src="markdown-diagrams.js">` after the sanitiser at `:199`.
  - `public/viewer-toolbar.js:61`, `public/viewer-panel.js:533` and `public/jsonl-viewer.js:590`.
  - `public/style.css`
- Tests: `test/markdown-diagrams.test.js` and `test/markdown-diagrams-wiring.test.js`.

---

### Task 0: packages

Check with `npm view <package> time --json` that mermaid 12.1.0 and dompurify 3.4.17 were each published at least two weeks ago, then `npm install --save-exact mermaid@12.1.0 dompurify@3.4.17` and commit package.json and package-lock.json: `chore(deps): mermaid and dompurify for diagram previews`.

### Task 1: Config, source check and SVG clean-up

**Files:** Create `public/markdown-diagrams.js`. Test `test/markdown-diagrams.test.js`.

**Interfaces (Produces):**
- `mermaidConfig(defaultKeys: string[]) -> object`: the locked config above.
- `checkDiagramSource(source: string) -> { ok: true } | { ok: false, reason: string }`. Port another fork's rules from `ea149add:public/viewer-toolbar.js:322-324`:
  - an HTML-tag regex run on the source after removing `<<…>>` annotations that contain no `=`;
  - `/&(?:#|lt;)|\b(?:img|icon)["']?\s*:|@import|(?:url|image-set)\s*\(/im`;
  - the sequenceDiagram `details` rule.
- `cleanDiagramSvg(svgText: string, DOMPurify) -> DocumentFragment | null`: DOMPurify with the options above, then the post-filter.
- `filterDiagramFragment(fragment) -> fragment`: the post-filter alone, so it can be tested on a fake tree.

- [ ] **Step 1: Write the failing tests:**
  - `mermaidConfig locks every default key plus secure, htmlLabels and themeCSS, with securityLevel strict and theme dark`.
  - `checkDiagramSource accepts plain flowchart, sequence, class and state diagrams`, with four real samples.
  - `checkDiagramSource refuses tags, entity-encoded tags, img/icon labels, @import, url( and image-set(`, with one assertion each.
  - `cleanDiagramSvg passes the exact DOMPurify options`: a fake `sanitize` records its second argument, and `assert.deepEqual` checks it against the constraint.
  - `filterDiagramFragment keeps #id hrefs and removes other hrefs, src and xml:base`.
  - `filterDiagramFragment empties a style with url(http, @import, expression( or a backslash, and keeps url(#grad)`.
- [ ] **Step 2:** Run `node --test test/markdown-diagrams.test.js`. Expected: FAIL.
- [ ] **Step 3:** Implement the functions in `public/markdown-diagrams.js`, exported through `module.exports` and `window`.
- [ ] **Step 4:** Run it again. Expected: PASS.
- [ ] **Step 5:** Commit both files: `feat(preview): locked mermaid settings, a source check and SVG clean-up for diagrams`.

### Task 2: Loader and render pass

**Files:** Modify `public/markdown-diagrams.js`. Extend `test/markdown-diagrams.test.js`.

**Interfaces:**
- Consumes Task 1.
- Produces:
  - `loadDiagramBundle(doc = document) -> Promise<{ mermaid, DOMPurify }>`. It appends `<script src="diagram-bundle.js">` once and caches the promise. On `error`, or when `window.SwitchboardDiagrams` is missing after `load`, it removes the script, clears the cache and rejects.
  - `renderDiagrams(rootEl: Element, deps = { load: loadDiagramBundle }) -> Promise<void>`. It finds `pre > code.language-mermaid` under `rootEl` and returns at once, without loading, when there are none.
    - Per root it keeps a generation number in a `WeakMap`. A call bumps it, and a result whose generation is stale is discarded.
    - It renders one block at a time with `mermaid.render('sb-mermaid-' + counter, source)`, then `checkDiagramSource`, then `cleanDiagramSvg`.
    - It replaces the `<pre>` with `<div class="md-diagram">` holding the fragment.
    - On any failure it replaces the `<pre>` with `<div class="md-diagram-error">`, which holds the note "Unable to render Mermaid diagram." and the source as text (`textContent`, never markup).
    - Successful SVGs are cached by source text, and repeats insert `fragment.cloneNode(true)`.
    - It calls `mermaid.initialize(mermaidConfig(...))` once, after the first load.

- [ ] **Step 1: Write the failing tests** (fake DOM nodes; a fake `load` returning a fake mermaid that resolves or rejects per source):
  - `renderDiagrams does not load the bundle when there is no mermaid block`.
  - `renderDiagrams renders blocks one at a time in document order`.
  - `a failing block shows the note and its source as text while the others render`.
  - `a second call on the same root discards the first call's late results`.
  - `a rejected load leaves the blocks as code with one note, and the next call loads again`.
  - `loadDiagramBundle adds one script for concurrent callers`.
  - `a repeated source uses the cache and does not call mermaid.render again`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement `loadDiagramBundle` and `renderDiagrams`.
- [ ] **Step 4:** Run the tests. Expected: PASS.
- [ ] **Step 5:** Commit: `feat(preview): render mermaid blocks one at a time, lazily, discarding stale results`.

### Task 3: Bundle and wiring

**Files:**
- Create `public/diagram-setup.js`.
- Modify:
  - `package.json`: a `bundle:diagrams` script, added to `start`, `electron`, `electron-dev`, `build*` and `release` beside `bundle:codemirror`.
  - `.gitignore`
  - `public/index.html`
  - `public/viewer-toolbar.js:61`, `public/viewer-panel.js:533` and `public/jsonl-viewer.js:590`
  - `public/style.css`
- Test `test/markdown-diagrams-wiring.test.js`.

**Interfaces:**
- Consumes `renderDiagrams` (Task 2). Each site calls `window.renderDiagrams?.(el)` right after its `innerHTML` assignment and does not wait for it.
- `diagram-setup.js` holds `import mermaid from 'mermaid'; import DOMPurify from 'dompurify'; window.SwitchboardDiagrams = { mermaid, DOMPurify };`.

- [ ] **Step 1: Write the failing tests:**
  - `toggleMarkdownPreview calls renderDiagrams with the preview element after filling it`. Load `public/viewer-toolbar.js` in a vm with a fake DOM, as `test/in-page-dialogs.test.js` does.
  - `the file-watcher re-render and the transcript text call renderDiagrams after their innerHTML assignment`. This is a source check on `viewer-panel.js` and `jsonl-viewer.js`, if loading them in a vm proves impractical.
  - `package.json start runs bundle:diagrams` and `.gitignore lists public/diagram-bundle.js`.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. CSS: `.md-diagram` (horizontal scroll, `max-width: 100%`, SVG `height: auto`) and `.md-diagram-error` (muted note above a `pre`).
- [ ] **Step 4:** Run `npm run bundle:diagrams` in the worktree, then the tests and the whole suite. Expected: the bundle builds, and the tests pass with the baseline unchanged. Note the bundle's size in the commit message.
- [ ] **Step 5:** Commit the changed files: `feat(preview): draw mermaid diagrams in the Markdown preview and transcripts`.

### Task 4: Manual check (by the owner, after the merge)

1. Open a `.md` file with a flowchart, a sequence diagram and a broken diagram, and switch to preview. Two diagrams draw; the broken one shows its source and the note.
2. Edit the file outside the app while the preview is open. The preview updates with no duplicate or stale diagram.
3. Open a hostile `.md`: a `%%{init}%%` that sets `securityLevel` to `loose`, a `click` callback, a `javascript:` link, `<img src=x onerror=…>` in a label, and `url(http://…)` in a `style`. Nothing runs, and the DevTools Network panel shows no outside request.
4. Open a transcript in which Claude answered with a mermaid block. It draws in the transcript viewer, while the sidebar hover preview still shows the source.
5. Before the first diagram is shown, the DevTools Network panel has no `diagram-bundle.js` request; it appears on first use.

## Re-check against 444855a (2026-10-27, session 3897e5fa)

Read-only re-check by a workflow agent (wf_e207e724-a96): the plan still holds; no task is overtaken and nothing is
built yet. Every public/ citation is unchanged at 444855a. Only package.json changed among the cited files (node-pty
"^1.0.0" -> "1.1.0" at :36), which only changes Task 0's baseline. mermaid@12.1.0 was published 2026-10-02 and
dompurify@3.4.17 on 2026-10-12, so both pass the two-week rule on 2026-10-27 (newest: mermaid 12.2.0 of 2026-10-13,
dompurify 3.4.17).
