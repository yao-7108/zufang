/**
 * db.js - IndexedDB 封装 (Wellcee)
 */

const DB_NAME = 'WellceeCollector';
const DB_VERSION = 1;
const STORE_NAME = 'listings';

class HouseDB {
  constructor() {
    this._db = null;
  }

  async open() {
    if (this._db) return this._db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          const store = db.createObjectStore(STORE_NAME, { keyPath: 'house_code' });
          store.createIndex('collected_at', 'collected_at');
          store.createIndex('price_num', 'price_num');
        }
      };
      req.onsuccess = (e) => {
        this._db = e.target.result;
        resolve(this._db);
      };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async save(items) {
    const db = await this.open();
    const arr = Array.isArray(items) ? items : [items];
    let added = 0, updated = 0;

    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);

      for (const item of arr) {
        if (!item.house_code) continue;
        const getReq = store.get(item.house_code);
        getReq.onsuccess = () => {
          const existing = getReq.result;
          if (existing) {
            const merged = { ...existing, ...item, updated_at: new Date().toISOString() };
            store.put(merged);
            updated++;
          } else {
            item.collected_at = new Date().toISOString();
            store.put(item);
            added++;
          }
        };
      }

      tx.oncomplete = () => resolve({ added, updated });
      tx.onerror = (e) => reject(e.target.error);
    });
  }

  async getAll() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async count() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async clear() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const req = tx.objectStore(STORE_NAME).clear();
      req.onsuccess = () => resolve();
      req.onerror = (e) => reject(e.target.error);
    });
  }
}

window.__houseDB = new HouseDB();
