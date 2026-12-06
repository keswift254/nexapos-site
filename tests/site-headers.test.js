// The site's .htaccess (security review 2026-11-26, finding 10): the browser-safety headers for the website, the web
// POS and the Lite till. Run: node --test tests/site-headers.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const htaccess = fs.readFileSync(path.join(__dirname, '..', '.htaccess'), 'utf8');
const header = (name) => htaccess.match(new RegExp(`Header always set ${name} "([^"]+)"`))?.[1];

test('the whole site is HTTPS only, never sniffed, never framed by another site', () => {
  assert.match(header('Strict-Transport-Security') || '', /^max-age=\d{7,}/);
  assert.equal(header('X-Content-Type-Options'), 'nosniff');
  assert.equal(header('X-Frame-Options'), 'SAMEORIGIN');
  assert.equal(header('Referrer-Policy'), 'strict-origin-when-cross-origin');
  assert.match(htaccess, /Header always unset X-Powered-By/);
});

test('location and microphone are refused, the camera is NOT (the tills scan barcodes with it)', () => {
  const policy = header('Permissions-Policy') || '';
  assert.match(policy, /geolocation=\(\)/);
  assert.match(policy, /microphone=\(\)/);
  assert.doesNotMatch(policy, /camera/);
});

test('hidden files are never served and folders are never listed', () => {
  assert.match(htaccess, /<FilesMatch "\^\\\.">\s*Require all denied\s*<\/FilesMatch>/);
  assert.match(htaccess, /^Options -Indexes$/m);
});

test('the web POS and the Lite till keep their own cache rules (not replaced by the site-wide file)', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app', '.htaccess'), 'utf8');
  const lite = fs.readFileSync(path.join(__dirname, '..', 'lite', '.htaccess'), 'utf8');
  assert.match(app, /AddType application\/wasm \.wasm/);
  assert.match(lite, /Cache-Control "no-cache, must-revalidate"/);
});
