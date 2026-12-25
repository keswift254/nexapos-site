// The shop and My account keep the customer's sign-in in the browser (security review 2026-12-25): they run no inline
// script, and their folder's .htaccess lets them run only this site's scripts and talk only to the shop's servers.
// Run: node --test tests/shop-page-policy.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

for (const folder of ['shop', 'account']) {
  test(`${folder}: no inline script, no inline handlers - only script files from this site`, () => {
    const html = read(`${folder}/index.html`);
    const scripts = [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)];
    assert.ok(scripts.length >= 3);
    for (const [, attrs, body] of scripts) {
      assert.match(attrs, /\bsrc="\/[^"]+"/, 'every script is a file of this site');
      assert.equal(body.trim(), '', 'no code inside a script tag');
    }
    assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no onclick= style handlers');
    assert.doesNotMatch(html, /javascript:/i);
    assert.match(html, new RegExp(`<script src="/${folder}/${folder}\\.js\\?v=\\d+"></script>`));
    assert.ok(fs.existsSync(path.join(root, folder, `${folder}.js`)));
  });

  test(`${folder}: the page policy allows only this site's scripts and the shop's own servers`, () => {
    const policy = read(`${folder}/.htaccess`).match(/Header always set Content-Security-Policy "([^"]+)"/)?.[1] || '';
    const parts = Object.fromEntries(policy.split(';').map((p) => p.trim().split(/\s+/)).filter((p) => p[0]).map((p) => [p[0], p.slice(1)]));
    assert.deepEqual(parts['script-src'], ["'self'"]);
    assert.deepEqual(parts['default-src'], ["'self'"]);
    assert.deepEqual(parts['connect-src'], ["'self'", 'https://license.nexapos.cc', 'https://sync.nexapos.cc']);
    assert.deepEqual(parts['object-src'], ["'none'"]);
    assert.deepEqual(parts['base-uri'], ["'self'"]);
    assert.ok(!policy.includes('unsafe-eval'));
    assert.ok(!(parts['script-src'] || []).includes("'unsafe-inline'"));
  });
}
