// 极简 IndexedDB：素材 Blob + 工程草稿，全部本地
const DB = 'web-jianying', V = 1;
function open(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, V);
    r.onupgradeneeded = () => { r.result.createObjectStore('assets'); r.result.createObjectStore('kv'); };
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function tx<T>(store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  return new Promise((res, rej) => {
    const t = db.transaction(store, mode); const req = fn(t.objectStore(store));
    req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error);
    t.oncomplete = () => db.close();
  });
}
export const idbPutAsset = (id: string, blob: Blob) => tx('assets', 'readwrite', s => s.put(blob, id));
export const idbGetAsset = (id: string) => tx<Blob | undefined>('assets', 'readonly', s => s.get(id));
export const idbDelAsset = (id: string) => tx('assets', 'readwrite', s => s.delete(id));
export const idbPutKV = (k: string, v: unknown) => tx('kv', 'readwrite', s => s.put(v, k));
export const idbGetKV = <T,>(k: string) => tx<T | undefined>('kv', 'readonly', s => s.get(k));
