import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertNotRejected, isAccepted, markAccepted, markRejected } from '../src/Utils/SapCredentials';

const system = (server: string, pwd = 'secret', client = '100') => ({ server, client, auth: { user: 'USER', pwd } });

describe('SapCredentials', () => {
  it('blocks rejected credentials for the whole system, whatever path was used', () => {
    const oError = markRejected(system('https://a:44300/sap/bc/adt'));
    assert.doesNotMatch(oError.message, /secret/);
    assert.throws(() => assertNotRejected(system('https://a:44300/')), /rejected \(401\)/);
  });

  it('does not block another password, client or system', () => {
    markRejected(system('https://b'));
    assert.doesNotThrow(() => assertNotRejected(system('https://b', 'other')));
    assert.doesNotThrow(() => assertNotRejected(system('https://b', 'secret', '200')));
    assert.doesNotThrow(() => assertNotRejected(system('https://c')));
  });

  it('remembers the accepted credentials', () => {
    assert.ok(!isAccepted(system('https://d')));
    markAccepted(system('https://d'));
    assert.ok(isAccepted(system('https://d/')));
    assert.ok(!isAccepted(system('https://d', 'other')));
  });
});
