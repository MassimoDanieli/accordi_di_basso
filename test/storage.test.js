import assert from 'node:assert/strict';

// A minimal IndexedDB: enough for ManicoStorage to open a database and write one record, with
// the outcome of each write chosen by the test (stored, storage full, or another failure).
let outcome = 'ok';
let openFails = false;

function request(result) {
  const req = { result, onsuccess: null, onerror: null };
  setTimeout(() => req.onsuccess?.());
  return req;
}

const database = {
  objectStoreNames: { contains: () => true },
  transaction() {
    const transaction = { error: null, oncomplete: null, onerror: null, onabort: null };
    transaction.objectStore = () => ({
      put() {
        setTimeout(() => {
          if (outcome === 'ok') { transaction.oncomplete?.(); return; }
          transaction.error = outcome === 'full'
            ? Object.assign(new Error('quota'), { name: 'QuotaExceededError' })
            : Object.assign(new Error('broken'), { name: 'UnknownError' });
          transaction.onabort?.();
        });
        return { onsuccess: null, onerror: null };
      },
      get: () => request(undefined),
      getAll: () => request([]),
      delete: () => request(undefined)
    });
    return transaction;
  }
};

globalThis.indexedDB = {
  open() {
    const req = { result: database, onsuccess: null, onerror: null, onupgradeneeded: null };
    setTimeout(() => (openFails ? req.onerror?.() : req.onsuccess?.()));
    return req;
  }
};

await import('../src/storage.js');
const S = globalThis.ManicoStorage;
const track = { id: 'track-1', title: 'Prova', events: [] };

assert.equal(S.durable(), true);

outcome = 'ok';
const kept = await S.save(track);
assert.equal(kept.id, 'track-1', 'a stored track comes back as the stored copy');

outcome = 'full';
await assert.rejects(S.save(track), error => error.message === 'NOT_SAVED' && error.reason === 'full',
  'a full disk must be reported, not swallowed');

outcome = 'broken';
await assert.rejects(S.save(track), error => error.message === 'NOT_SAVED' && error.reason === 'failed',
  'any other refusal must be reported too');

// A database that cannot be opened at all: a fresh copy of the module, which opens it again.
openFails = true;
const before = globalThis.ManicoStorage;
await import('../src/storage.js?unavailable');
const Fresh = globalThis.ManicoStorage;
assert.notEqual(Fresh, before);
await assert.rejects(Fresh.save(track), error => error.message === 'NOT_SAVED' && error.reason === 'unavailable',
  'a browser that refuses the database must be reported');

console.log('Manico storage tests passed.');
