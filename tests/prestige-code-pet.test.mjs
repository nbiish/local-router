import test from 'node:test';
import assert from 'node:assert/strict';
import { renderAccountPage } from '../build/ui/pages/account.js';

test('account page renders cosmetic packet companion without functional gating language', () => {
  const html = renderAccountPage({ defaultFallbackModelsText: 'modal-proxy-a' });
  assert.match(html, /id="acctPacketPet"/);
  assert.match(html, /Prestige Companion/);
  assert.match(html, /Cosmetic only/);
  assert.match(html, /Free forever on localhost\. Recognized the longer you run\./);
  assert.doesNotMatch(html, /prestige unlocks? (devices|sync|provider|model)/i);
});
