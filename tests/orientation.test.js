import test from 'node:test';
import assert from 'node:assert/strict';
import { isMobileDevice } from '../src/ui/orientation.js';

for (const [name, navigator, expected] of [
  ['iPhone', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' }, true],
  ['Android tablet', { userAgent: 'Mozilla/5.0 (Linux; Android 15; Tablet)' }, true],
  ['iPad desktop UA', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15)', platform: 'MacIntel', maxTouchPoints: 5 }, true],
  ['mobile UA hints', { userAgentData: { mobile: true } }, true],
  ['Windows touch laptop', { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)', maxTouchPoints: 10 }, false],
  ['Mac laptop', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X)', maxTouchPoints: 0 }, false],
  ['Linux desktop', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' }, false],
]) {
  test(`automatic device detection: ${name}`, () => {
    assert.equal(isMobileDevice(navigator), expected);
  });
}
