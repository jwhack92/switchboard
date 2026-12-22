'use strict';
// preview-assets.js: what a page of the project may load in its preview.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPreviewAssetUrl, handlePreviewAssetRequest } = require('../preview-assets');

const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-preview-')));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

test('a previewed page gets its own files, inline styles and data: pictures, and nothing from the network', async () => {
  const page = path.join(dir, 'page.html');
  fs.writeFileSync(page, '<link rel="stylesheet" href="page.css"><p style="color:red">x</p>');
  fs.writeFileSync(path.join(dir, 'page.css'), 'p{}');
  const url = createPreviewAssetUrl(page);
  for (const [name, type] of [['page.html', 'text/html'], ['page.css', 'text/css']]) {
    const answer = await handlePreviewAssetRequest(new Request(url.replace(/page\.html$/, name)));
    assert.deepEqual([answer.status, answer.headers.get('content-type')], [200, type]);
    const policy = Object.fromEntries(answer.headers.get('content-security-policy').split('; ').map((rule) => { const [what, ...from] = rule.split(' '); return [what, from]; }));
    assert.deepEqual(policy, {
      'default-src': ["'self'", 'switchboard-preview:', 'data:', 'blob:'],
      'style-src': ["'self'", 'switchboard-preview:', "'unsafe-inline'"],
      'form-action': ["'none'"],
      'base-uri': ["'none'"],
    });
  }
});

test('a project on a mapped or subst drive has its preview: the page and the request spell the folder the same way', async (t) => {
  const page = path.join(dir, 'mapped.html');
  fs.writeFileSync(page, '<p>x</p>');
  const url = createPreviewAssetUrl(page);
  // The native realpath of Windows answers \\\\server\\share\\proj for Z:\\proj, the one of node keeps Z:.
  t.mock.method(fs.promises, 'realpath', async (file) => path.join(path.parse(dir).root, 'server', 'share', path.basename(file)));
  assert.equal((await handlePreviewAssetRequest(new Request(url))).status, 200);
});
