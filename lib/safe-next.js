/** A base for resolving `next` when there is no window (tests, server render). */
const FALLBACK_ORIGIN = 'http://admin.invalid';

/**
 * Only same-app paths are allowed as a post-login destination (no open redirect, BO24 M6).
 *
 * The value is resolved the way the browser will resolve it, against the current origin, and
 * kept only when it stays on that origin; the result is `pathname + search + hash`, never the
 * raw string. Control characters (tab, newline, … which the URL parser strips, turning
 * `/<tab>/evil.example` into `//evil.example`) and backslashes (which browsers treat as `/`)
 * are refused outright.
 */
export function safeNext(value, origin) {
  if (typeof value !== 'string' || value === '') return '/';
  if (/[\u0000-\u001f\u007f\\]/.test(value)) return '/';
  if (!value.startsWith('/') || value.startsWith('//')) return '/';
  const base = origin || (typeof window !== 'undefined' ? window.location.origin : FALLBACK_ORIGIN);
  let url;
  let expected;
  try {
    expected = new URL(base).origin;
    url = new URL(value, base);
  } catch {
    return '/';
  }
  if (url.origin !== expected) return '/';
  const path = `${url.pathname}${url.search}${url.hash}`;
  // Dot segments can normalise into `//host` (`/.//evil` → `//evil`): check the output too.
  if (path.startsWith('//') || new URL(path, base).origin !== expected) return '/';
  if (/^\/(login|setup)(\/|\?|#|$)/.test(path)) return '/';
  return path;
}
