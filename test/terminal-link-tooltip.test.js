'use strict';
// The box that says where a link in the terminal leads (public/terminal-links.js createTooltip).

const test = require('node:test');
const assert = require('node:assert/strict');
const { createTooltip } = require('../public/terminal-links');

function setup() {
  const shown = [];
  const make = () => ({
    style: {}, children: [], setAttribute() {}, appendChild(child) { this.children.push(child); },
    remove() { shown.splice(shown.indexOf(this), 1); }, getBoundingClientRect: () => ({ width: 100, height: 20 }),
  });
  const container = {
    isConnected: true, ownerDocument: { defaultView: { innerWidth: 800, innerHeight: 600 }, createElement: make },
    querySelector: () => ({ appendChild: (el) => shown.push(el) }),
  };
  return { shown, tooltip: createTooltip(container) };
}
const at = { clientX: 40, clientY: 50 };

test('it comes for a pointer that rests on the link, and not for one that passes over it', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { shown, tooltip } = setup();
  tooltip.show(at, '/work/a.js');
  t.mock.timers.tick(200);
  tooltip.hide();
  t.mock.timers.tick(1000);
  assert.equal(shown.length, 0);
  tooltip.show(at, '/work/a.js');
  tooltip.show(at, '/work/b.js');
  t.mock.timers.tick(400);
  assert.deepEqual(shown.map((el) => el.textContent), ['/work/b.js']);
  tooltip.hide();
  assert.equal(shown.length, 0);
});

test('it does not come any more once its terminal is gone', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { shown, tooltip } = setup();
  tooltip.show(at, '/work/a.js');
  tooltip.dispose();
  t.mock.timers.tick(1000);
  assert.equal(shown.length, 0);
});
