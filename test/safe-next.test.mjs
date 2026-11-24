// Run: npm test  (Node 22+; lib/*.js is ESM, loaded through syntax detection)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { safeNext } from '../lib/safe-next.js';

const ORIGIN = 'https://admin.example';
// What login-screen does: URLSearchParams decodes once, then safeNext.
const fromQuery = (raw) => safeNext(new URLSearchParams(`next=${raw}`).get('next'), ORIGIN);

test('a normal path (with query and hash) is kept', () => {
  assert.equal(safeNext('/customers?state=GRACE#top', ORIGIN), '/customers?state=GRACE#top');
  assert.equal(fromQuery('%2Fcustomers%2Forg-abc'), '/customers/org-abc');
  assert.equal(safeNext('/a/../staff', ORIGIN), '/staff');
});

test('tab and newline tricks (%09, %0a, %0d) are refused', () => {
  assert.equal(fromQuery('/%09/evil.example'), '/');
  assert.equal(fromQuery('/%0a/evil.example'), '/');
  assert.equal(fromQuery('/%0d%0a/evil.example'), '/');
  assert.equal(safeNext('/\t/evil.example', ORIGIN), '/');
  assert.equal(safeNext('/\n/evil.example', ORIGIN), '/');
});

test('backslashes and protocol-relative URLs are refused', () => {
  assert.equal(safeNext('/\\evil.example', ORIGIN), '/');
  assert.equal(safeNext('/\\/evil.example', ORIGIN), '/');
  assert.equal(safeNext('/ok\\path', ORIGIN), '/');
  assert.equal(fromQuery('/%5Cevil.example'), '/');
  assert.equal(safeNext('//evil.example', ORIGIN), '/');
  assert.equal(fromQuery('%2F%2Fevil.example'), '/');
  // Dot segments normalising into `//host`.
  assert.equal(safeNext('/.//evil.example', ORIGIN), '/');
  assert.equal(safeNext('/a/..//evil.example', ORIGIN), '/');
});

test('absolute and non-path URLs are refused', () => {
  assert.equal(safeNext('https://evil.example/', ORIGIN), '/');
  assert.equal(safeNext('https://admin.example/customers', ORIGIN), '/');
  assert.equal(safeNext('javascript:alert(1)', ORIGIN), '/');
  assert.equal(safeNext('customers', ORIGIN), '/');
  assert.equal(safeNext('', ORIGIN), '/');
  assert.equal(safeNext(null, ORIGIN), '/');
});

test('login and setup are never a destination', () => {
  assert.equal(safeNext('/login', ORIGIN), '/');
  assert.equal(safeNext('/login?next=/x', ORIGIN), '/');
  assert.equal(safeNext('/setup?token=abc', ORIGIN), '/');
  assert.equal(safeNext('/loginhelp', ORIGIN), '/loginhelp');
});

test('every result resolves on the same origin', () => {
  const samples = ['/%09/evil.example', '/x', '/%5C%5Cevil.example', '/.%2F%2Fevil'];
  for (const raw of samples) {
    const out = fromQuery(raw);
    assert.equal(new URL(out, ORIGIN).origin, ORIGIN, `${raw} → ${out}`);
  }
});
