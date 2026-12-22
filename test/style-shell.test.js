'use strict';
// Rules of public/style.css that look harmless to undo.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const PUBLIC = path.join(__dirname, '..', 'public');
const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '');

const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(m => ({ selector: m[1].trim(), body: m[2] }));
const bodies = selector => rules.filter(r => r.selector.split(/,\s*/).includes(selector)).map(r => r.body).join('');

test('session and project states run no endless CSS animation', () => {
  // The compositor draws every display frame for as long as one runs, and these
  // states last for hours. Measured with ten busy rows: over 80 percent of a core.
  const endless = rules.filter(r => /cli-busy|needs-attention|proj-dot|slug-group-dot|data-state/.test(r.selector)
    && /animation:[^;]*infinite/.test(r.body)).map(r => r.selector);
  assert.deepEqual(endless, []);
});

test('the busy ring is an animated PNG that loops for ever', () => {
  assert.equal(css.match(/url\("busy-spinner\.png"\)/g)?.length, 3, 'project pane, project dot, card of the grid');
  const png = fs.readFileSync(path.join(PUBLIC, 'busy-spinner.png'));
  const at = png.indexOf('acTL');
  assert.ok(at !== -1, 'animated');
  assert.deepEqual([png.readUInt32BE(at + 4), png.readUInt32BE(at + 8)], [8, 0], 'eight frames, no end');
});

test('reduced motion replaces the turning ring in every rule that sets it', () => {
  // The override must repeat each selector: a shorter one is less specific than
  // the '.running' variant and loses to it.
  const at = css.indexOf('@media (prefers-reduced-motion: reduce) {\n  .pane-session.cli-busy');
  const still = css.slice(at, css.indexOf('}', at));
  const turning = rules.filter(r => r.body.includes('busy-spinner.png')).flatMap(r => r.selector.split(/,\s*/));
  assert.ok(at !== -1 && turning.length >= 2);
  assert.ok(at > css.lastIndexOf('busy-spinner.png'), 'and it comes after them');
  const overridden = still.slice(still.indexOf('{') + 1, still.lastIndexOf('{')).split(',').map(s => s.trim());
  assert.deepEqual(turning.filter(selector => !overridden.includes(selector)), []);
});

test('the sidebar takes the height of the app container, which cannot scroll', () => {
  assert.match(bodies('#app-container'), /overflow:\s*clip/);
  for (const id of ['#sidebar', '#sidebar-resize-handle']) assert.doesNotMatch(bodies(id), /100vh/, id);
});
