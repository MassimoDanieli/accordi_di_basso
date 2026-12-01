(function initManicoStorage(root) {
  'use strict';

  const DB = 'manico-bass-transcriber';
  const STORE = 'tracks';
  let promise = null;
  const memory = new Map();

  const result = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  async function database() {
    if (typeof indexedDB === 'undefined') return null;
    if (promise) return promise;
    promise = new Promise(resolve => {
      let request;
      try { request = indexedDB.open(DB, 1); }
      catch (error) { resolve(null); return; }
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'id' });
          store.createIndex('updatedAt', 'updatedAt');
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    });
    return promise;
  }

  /**
   * A track that is kept only in memory for this visit, because the device would not store it.
   * reason: 'full' when the browser's space is used up, 'unavailable' when there is no database
   * to write to, 'failed' for anything else.
   */
  function notSaved(reason, track, cause) {
    const error = new Error('NOT_SAVED');
    error.reason = reason;
    error.track = track;
    if (cause) error.cause = cause;
    return error;
  }

  const isQuota = error => error?.name === 'QuotaExceededError'
    || error?.code === 22 || error?.code === 1014 || error?.name === 'NS_ERROR_DOM_QUOTA_REACHED';

  /** Whether tracks outlive the page: false where there is no IndexedDB at all (tests, old browsers). */
  const durable = () => typeof indexedDB !== 'undefined';

  /**
   * Stores a track. Resolves with the stored copy; rejects with an Error 'NOT_SAVED' (see
   * notSaved) when the device refused it, so that the page can say so instead of letting the
   * track vanish at the next visit. The copy stays in memory either way.
   */
  async function save(track) {
    const copy = typeof structuredClone === 'function' ? structuredClone(track) : track;
    memory.set(copy.id, copy);
    if (!durable()) return copy;
    const db = await database();
    if (!db) throw notSaved('unavailable', copy);
    try {
      const transaction = db.transaction(STORE, 'readwrite');
      transaction.objectStore(STORE).put(copy);
      // put() succeeding is not enough: a full disk is reported when the transaction commits.
      await new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error || new Error('AbortError'));
      });
    } catch (error) {
      throw notSaved(isQuota(error) ? 'full' : 'failed', copy, error);
    }
    return copy;
  }

  async function get(id) {
    const db = await database();
    if (!db) return memory.get(id) || null;
    try {
      const value = await result(db.transaction(STORE, 'readonly').objectStore(STORE).get(id));
      if (value) memory.set(value.id, value);
      return value || null;
    } catch (error) { return memory.get(id) || null; }
  }

  async function list() {
    const db = await database();
    let rows = [...memory.values()];
    if (db) {
      try { rows = await result(db.transaction(STORE, 'readonly').objectStore(STORE).getAll()); }
      catch (error) { /* memory fallback */ }
    }
    return rows.filter(track => !track.demo).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function remove(id) {
    memory.delete(id);
    const db = await database();
    if (db) {
      try { await result(db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id)); }
      catch (error) { /* memory deletion already completed */ }
    }
  }

  async function persist() {
    try { return navigator.storage?.persist ? await navigator.storage.persist() : false; }
    catch (error) { return false; }
  }

  async function estimate() {
    try { return navigator.storage?.estimate ? await navigator.storage.estimate() : { usage: 0, quota: 0 }; }
    catch (error) { return { usage: 0, quota: 0 }; }
  }

  root.ManicoStorage = { save, get, list, remove, persist, estimate, durable };
})(globalThis);
