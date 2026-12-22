'use strict';
// A link in a project that leads to another computer (network-link.js) is known by what the
// link says. The paths are those of Windows, on any system.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const networkLink = require('../network-link');
const { resolveProjectEntry } = require('../project-files');

/** links: path in lower case -> what stands in the link. */
function leads(links, root, relative) {
  const asked = [];
  const readlink = (at) => {
    asked.push(at);
    const to = links[at.toLowerCase()];
    if (to === undefined) throw Object.assign(new Error('EINVAL'), { code: 'EINVAL' });
    return to;
  };
  const answer = networkLink.leadsToNetwork(root, relative, { platform: 'win32', readlink });
  return { answer, asked };
}

test('a link to a share is seen before anything behind it is asked for', () => {
  const { answer, asked } = leads({ 'c:\\work\\docs': '\\\\far\\share\\docs' }, 'C:\\work', 'docs\\sub\\a.md');
  assert.equal(answer, true);
  assert.deepEqual(asked, ['C:\\work\\docs']);
  for (const to of ['//far/share', '\\\\?\\UNC\\far\\share', '\\\\.\\pipe\\x']) assert.equal(leads({ 'c:\\work\\a': to }, 'C:\\work', 'a').answer, true, to);
});

test('also over other links, and a circle ends', () => {
  const links = { 'c:\\work\\a': '..\\other\\b', 'c:\\other\\b': 'D:\\c', 'd:\\c\\d': '\\\\far\\share' };
  assert.equal(leads(links, 'C:\\work', 'a/d/e').answer, true);
  assert.equal(leads(links, 'C:\\work', 'a/x').answer, false);
  assert.equal(leads({ 'c:\\work\\a': 'a' }, 'C:\\work', 'a').answer, true);
});

test('links on this computer, and within the share the project is on, are none', () => {
  for (const to of ['C:\\work\\b', '..\\b', '\\\\?\\C:\\work\\b', '\\\\?\\Volume{0a}\\b']) assert.equal(leads({ 'c:\\work\\a': to }, 'C:\\work', 'a\\x').answer, false, to);
  const root = '\\\\nas\\team\\work';
  assert.equal(leads({ '\\\\nas\\team\\work\\a': '\\\\NAS\\team\\work\\b' }, root, 'a').answer, false);
  assert.equal(leads({ '\\\\nas\\team\\work\\a': '\\\\far\\team\\work' }, root, 'a').answer, true);
  assert.equal(networkLink.leadsToNetwork('/work', 'a', { platform: 'linux', readlink: () => assert.fail('not asked') }), false);
});

test('a file of a project is not looked for behind such a link', (t) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-network-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.writeFileSync(path.join(root, 'a.md'), '');
  t.mock.method(networkLink, 'leadsToNetwork', (_root, relative) => relative === 'a.md');
  const real = t.mock.method(fs, 'realpathSync');
  assert.throws(() => resolveProjectEntry(root, 'a.md'), /outside the project folder/);
  assert.deepEqual(real.mock.calls.map(({ arguments: [file] }) => file), [root]);
});
