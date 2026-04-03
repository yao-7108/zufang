/**
 * db.js - IndexedDB 封装
 * 闲鱼房源只有搜索列表页，不需要 list/detail/merged 三层，单 store 即可
 */

const DB_NAME = 'GoofishCollector';
const DB_VERSION = 1;
const STORE = 'listings';

class HouseDB {
  constructor() { this._db = null; }

  async open() {
    if (this._db) return this._db;
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const store = db.createObjectStore(STORE, { keyPath: 'item_id' });
          store.createIndex('collected_at', 'collected_at');
          store.createIndex('price', 'price');
        }
      };
      req.onsuccess = (e) => { this._db = e.target.result; resolve(this._db); };
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async save(items) {
    const db = await this.open();
    const arr = Array.isArray(items) ? items : [items];
    let added = 0, updated = 0;
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      for (const item of arr) {
        if (!item.item_id) continue;
        const getReq = store.get(item.item_id);
        getReq.onsuccess = () => {
          if (getReq.result) {
            store.put({ ...getReq.result, ...item, updated_at: new Date().toISOString() });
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
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async count() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const req = tx.objectStore(STORE).count();
      req.onsuccess = () => resolve(req.result);
      req.onerror = (e) => reject(e.target.error);
    });
  }

  async clear() {
    const db = await this.open();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const req = tx.objectStore(STORE).clear();
      req.onsuccess = () => resolve();
      req.onerror = (e) => reject(e.target.error);
    });
  }
}

window.__houseDB = new HouseDB();
