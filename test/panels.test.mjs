import test from 'node:test';
import assert from 'node:assert/strict';
import { slotFrom, normalizeLayout, DEFAULT_LAYOUT } from '../web/src/panels.js';

test('sesle soylenen panel yeri anlasilir', () => {
  assert.equal(slotFrom('sağ'), 'sag');
  assert.equal(slotFrom('üst sol'), 'sol');
  assert.equal(slotFrom('alt3'), 'a3');
  assert.equal(slotFrom('alt 5'), 'a5');
  assert.equal(slotFrom('orta'), null);
});

test('bozuk panel yerlesimi varsayilana doner', () => {
  assert.deepEqual(normalizeLayout(null), DEFAULT_LAYOUT);
  const l = normalizeLayout({ sol: { type: 'web', url: 'javascript:alert(1)' }, sag: { type: 'yok' }, a1: { type: 'web', url: 'https://x.com' } });
  assert.deepEqual(l.sol, { type: 'web' });
  assert.deepEqual(l.sag, DEFAULT_LAYOUT.sag);
  assert.deepEqual(l.a1, { type: 'web', url: 'https://x.com' });
});
